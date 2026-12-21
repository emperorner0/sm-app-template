import { assert, beforeEach, expect, it, vi } from "vitest";
import { appConfig } from "@/app.config";
import { METADATA_WAIT_MS } from "./evidence";
import { CACHE_POLICY } from "./query-cache";
import { WarehouseError } from "./warehouse-error";
import { confirmedMiss, loadModuleAvailability } from "./module-readiness.server";
const { query, guard, metadata, stores, documented } = vi.hoisted(() => ({
  query: vi.fn(),
  guard: vi.fn(),
  metadata: vi.fn(),
  stores: vi.fn(),
  documented: vi.fn(),
}));
vi.mock("./stores.server", () => ({ loadStores: stores }));
vi.mock("@/lib/auth/require-viewer", () => ({ requireViewer: guard }));
vi.mock("./report-metadata.server", () => ({ loadReportMetadata: metadata }));
/** The dataset the data dictionary documents the experimental models in. Nothing derives it. */
const EXPERIMENTAL = "journeys_lane_b";
beforeEach(() => {
  stores.mockResolvedValue([{ id: "store" }]);
  documented.mockResolvedValue({ rows: [{ dataset_name: EXPERIMENTAL }] });
});

/** The transformed dataset by default, or the dataset a relation or caller names. */
const table = (name: string, dataset = "dataset") => {
  const [inDataset, relation] = name.includes(".") ? name.split(".") : [dataset, name];
  return `\`project.${inDataset}.${relation}\``;
};
/** The dictionary's experimental dataset lookup is answered apart from readiness's own reads. */
const warehouseQuery = (request: { name: string }, options?: unknown) =>
  request.name === "experimental_dataset" ? documented(request) : query(request, options);
const live = (storeId: string | null = null) => ({
  mode: "live",
  storeId,
  warehouse: { table, query: warehouseQuery },
});
/** A relation as dictionaryIdentity() resolves it: `experimental.` through the dictionary, any other through table(). */
const identity = (relation: string) =>
  relation.startsWith("experimental.")
    ? [EXPERIMENTAL, relation.slice("experimental.".length)]
    : table(relation).replaceAll("`", "").split(".").slice(-2);
const requirements = appConfig.nav.flatMap((item) => [
  ...(item.requirement ? [item.requirement] : []),
  ...Object.values(item.sections ?? {}).flatMap((source) => [source, ...(source.alsoRequires ?? [])]),
]);
const relationOf = (part: { relation: string; dataset?: string }) =>
  part.dataset ? part.dataset + "." + part.relation : part.relation;
/** Every required column of every report, as INFORMATION_SCHEMA lists them. */
const allColumns = requirements.flatMap((r) =>
  ["sm_store_id", ...(r.fields ?? [])].map((column_name) => ({ table_name: r.relation, column_name })),
);

it("uses confirmed store coverage and checks section fields separately", async () => {
  const source = "rpt_subscriptions_performance_daily";
  const fields = appConfig.nav.find((item) => item.href === "/subscriptions")?.sections?.subscriptions?.fields ?? [];
  guard.mockResolvedValue(live());
  query.mockResolvedValue({
    rows: ["sm_store_id", ...fields].map((column_name) => ({ table_name: source, column_name })),
  });
  metadata.mockImplementation(async (store: string) => ({
    sources: [{ dataset: "dataset", relation: source, hasData: store === "connected" }],
  }));
  const ready = await loadModuleAvailability("connected");
  expect(ready.missing["/subscriptions"]).toBeUndefined();
  expect(ready.missing["/subscriptions#subscription-list"]).toBe(
    "Subscription data is not published for this store yet.",
  );
  expect(ready.absent).toContain("/subscriptions#subscription-list");
  expect((await loadModuleAvailability("other")).missing["/subscriptions"]).toContain("Daily subscription records");
  query.mockRejectedValue(new WarehouseError("permission_denied"));
  metadata.mockResolvedValue({ sources: [] });
  const unavailableCheck = await loadModuleAvailability("other");
  expect(unavailableCheck.unknown).toContain("/subscriptions");
  expect(unavailableCheck.missing["/subscriptions"]).toBeUndefined();
});

it("never waits the warehouse's full deadline for metadata: every metadata read it asks for is bounded", async () => {
  guard.mockResolvedValue(live());
  query.mockResolvedValue({ rows: allColumns });
  metadata.mockResolvedValue({ sources: [] });
  await loadModuleAvailability("connected");
  expect(metadata).toHaveBeenCalled();
  for (const [, , options] of metadata.mock.calls) expect(options).toEqual({ waitMs: METADATA_WAIT_MS });
});
it("a report asks for itself alone: the same answer for it, and none of another report's reads", async () => {
  // Org-wide, so the navigation includes the all-stores portfolio report; no dictionary evidence, so every
  // report falls to a coverage check, which finds no rows for this store and rows across the portfolio.
  guard.mockResolvedValue(live(null));
  metadata.mockResolvedValue({ sources: [] });
  query.mockImplementation(async (request: { name: string; sql: string; params: { value: unknown }[] }) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: allColumns };
    if (request.name === "module_portfolio_coverage") return { rows: [{ present: 1 }] };
    return { rows: [] };
  });
  const names = () => query.mock.calls.map(([request]) => (request as { name: string }).name);
  const everything = await loadModuleAvailability("store");
  expect(everything.missing["/overview"]).toBeTruthy();
  expect(names()).toContain("module_portfolio_coverage");
  expect(documented).toHaveBeenCalled();

  query.mockClear();
  metadata.mockClear();
  documented.mockClear();
  const own = await loadModuleAvailability("store", "/overview");
  expect(own.missing["/overview"]).toBe(everything.missing["/overview"]);
  expect(Object.keys(own.missing).every((key) => key === "/overview" || key.startsWith("/overview#"))).toBe(true);
  // Another report's experimental relation and the portfolio check are not this report's waves.
  expect(documented).not.toHaveBeenCalled();
  expect(names()).not.toContain("module_portfolio_coverage");
  const overview = appConfig.nav.find((item) => item.href === "/overview")?.requirement;
  assert.isDefined(overview);
  expect(metadata.mock.calls.map(([, relations]) => relations)).toEqual([[relationOf(overview)]]);
});

it("names an unpublished relation as unpublished and only a missing column as a field problem", async () => {
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({ sources: [] });
  const model = appConfig.nav.find((item) => item.href === "/multi-touch-attribution")?.sections?.["mta-model"];
  assert.isDefined(model);
  query.mockImplementation(async (request) => {
    if (request.name !== "module_columns") return { rows: [] };
    // The journey table is absent; the support tickets table lacks one required column.
    return {
      rows: allColumns.filter(
        (column) =>
          column.table_name !== model.relation &&
          !(column.table_name === "obt_customer_support_tickets" && column.column_name === "ticket_status"),
      ),
    };
  });
  const ready = await loadModuleAvailability("store");
  expect(ready.missing["/multi-touch-attribution#mta-model"]).toBe(
    "Customer journey data is not published for this store yet.",
  );
  expect(ready.missing["/multi-touch-attribution#mta-model"]).not.toMatch(/access/);
  expect(ready.missing["/customer-service#service-age"]).toMatch(/^Required fields missing from .*: ticket_status\.$/);
  expect(ready.absent).toEqual(
    expect.arrayContaining(["/multi-touch-attribution#mta-model", "/customer-service#service-age"]),
  );
  expect(ready.unconfirmed ?? []).not.toContain("/multi-touch-attribution#mta-model");
});

it.each(["no columns", "only the store ID", "all required columns"])(
  "lets Overview load when its stale schema lists %s",
  async (listed) => {
    const overview = appConfig.nav.find((item) => item.href === "/overview")?.requirement;
    assert.isDefined(overview);
    guard.mockResolvedValue(live());
    metadata.mockResolvedValue({ sources: [{ dataset: "dataset", relation: overview.relation, hasData: true }] });
    const rows = allColumns.filter(
      (column) =>
        column.table_name === overview.relation &&
        (listed === "all required columns" || (listed === "only the store ID" && column.column_name === "sm_store_id")),
    );
    query.mockResolvedValue({ rows, servedFrom: "app-cache", stale: true });
    const ready = await loadModuleAvailability("store", "/overview");
    expect(ready.unknown.includes("/overview")).toBe(listed !== "all required columns");
    expect(ready.absent).not.toContain("/overview");
    // Even a genuinely empty report does not prove the table or column is missing.
    expect(await confirmedMiss(ready, "/overview", async () => true)).toBeNull();
  },
);

it("reads each relation's columns from the dataset its section declares", async () => {
  const declared = requirements.filter((r) => "dataset" in r && r.dataset);
  expect(declared.length).toBeGreaterThan(0);
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({ sources: [] });
  const reads: { schema: string; relations: string[] }[] = [];
  query.mockImplementation(async (request) => {
    if (request.name !== "module_columns") return { rows: [] };
    const schema = /FROM (`[^`]+`)/.exec(request.sql)?.[1] ?? "";
    reads.push({ schema, relations: JSON.parse(request.params[1].value) });
    // The experimental dataset cannot be read: its sections stay unchecked, never "not published".
    if (schema.includes(EXPERIMENTAL)) throw new WarehouseError("not_found");
    return { rows: allColumns };
  });
  const ready = await loadModuleAvailability("store");
  for (const part of declared) {
    const schema = `\`project.${identity(relationOf(part))[0]}.INFORMATION_SCHEMA.COLUMNS\``;
    expect(reads.find((read) => read.schema === schema)?.relations).toContain(part.relation);
  }
  expect(reads.find((read) => read.schema === "`project.dataset.INFORMATION_SCHEMA.COLUMNS`")?.relations).not.toContain(
    declared[0]?.relation,
  );
  expect(ready.missing["/multi-touch-attribution#mta-model"]).toBeUndefined();
  expect(ready.unknown).toContain("/multi-touch-attribution#mta-model");
});

it.each([
  ["none", []],
  ["several", [{ dataset_name: "sm_experimental" }, { dataset_name: EXPERIMENTAL }]],
])(
  "reports an experimental model as not published when the dictionary documents %s of its datasets",
  async (_, rows) => {
    guard.mockResolvedValue(live());
    metadata.mockClear().mockResolvedValue({ sources: [] });
    documented.mockResolvedValue({ rows });
    const reads: string[] = [];
    query.mockImplementation(async (request) => {
      reads.push(request.sql + JSON.stringify(request.params));
      // Every published relation has this store's rows; only the model is in question.
      if (request.name.endsWith("_coverage")) return { rows: [{ present: 1 }] };
      return { rows: request.name === "module_columns" ? allColumns : [] };
    });
    const ready = await loadModuleAvailability("store");
    expect(ready.missing["/multi-touch-attribution#mta-model"]).toBe(
      "Customer journey data is not published for this store yet.",
    );
    expect(ready.absent).toContain("/multi-touch-attribution#mta-model");
    expect(ready.unconfirmed ?? []).not.toContain("/multi-touch-attribution#mta-model");
    // No dataset is guessed: neither the schema, the dictionary evidence nor a row check reads the model.
    expect(reads.join("\n")).not.toContain("obt_purchase_journeys_with_mta_models");
    expect(metadata.mock.calls.flatMap(([, relations]) => relations)).not.toContain(
      "experimental.obt_purchase_journeys_with_mta_models",
    );
    expect(ready.missing["/attribution#attribution"]).toBeUndefined();
  },
);

it("leaves an experimental model unchecked when the dictionary lookup fails", async () => {
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({ sources: [] });
  documented.mockRejectedValue(new WarehouseError("permission_denied"));
  query.mockImplementation(async (request) => ({ rows: request.name === "module_columns" ? allColumns : [] }));
  const ready = await loadModuleAvailability("store");
  expect(ready.missing["/multi-touch-attribution#mta-model"]).toBeUndefined();
  expect(ready.unknown).toContain("/multi-touch-attribution#mta-model");
});

it("marks a miss the dictionary alone observed as unconfirmed, and a row check's miss as confirmed", async () => {
  guard.mockResolvedValue(live());
  const fulfillment = appConfig.nav.find((item) => item.href === "/fulfillment")?.sections ?? {};
  const relations = new Set(Object.values(fulfillment).map((s) => s.relation));
  // The dictionary says the store has no fulfillment rows; it observed nothing for subscriptions.
  metadata.mockImplementation(async (_store: string, names: string[]) => ({
    sources: names
      .filter((relation) => relations.has(relation))
      .map((relation) => ({ dataset: "dataset", relation, hasData: false, consistency: "consistent" })),
  }));
  query.mockImplementation(async (request) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: allColumns };
    return { rows: [] };
  });
  const ready = await loadModuleAvailability("store");
  expect(ready.missing["/fulfillment"]).toBeTruthy();
  expect(ready.unconfirmed).toContain("/fulfillment");
  expect(ready.unconfirmed).toContain("/fulfillment#fulfillment");
  expect(ready.missing["/subscriptions"]).toBeTruthy();
  expect(ready.unconfirmed ?? []).not.toContain("/subscriptions");
});

it("leaves a row check's miss unconfirmed while the cache serves it stale, so the report's own queries decide", async () => {
  // Org-wide, with no dictionary evidence: every report falls to a row check, the portfolio's included, and the
  // cache answers each one empty, as it stored them before the store's first delivery.
  guard.mockResolvedValue(live(null));
  metadata.mockResolvedValue({ sources: [] });
  let stale = true;
  query.mockImplementation(async (request: { name: string }) =>
    request.name === "module_columns"
      ? { rows: allColumns }
      : { rows: [], servedFrom: "app-cache", ...(stale ? { stale: true } : {}) },
  );
  const cached = await loadModuleAvailability("store");
  for (const href of ["/overview", "/stores"]) {
    expect(cached.missing[href], href).toBeTruthy();
    expect(cached.unconfirmed, href).toContain(href);
  }
  expect(await confirmedMiss(cached, "/overview")).toBeNull();
  expect(await confirmedMiss(cached, "/overview", async () => true)).toBe(cached.missing["/overview"]);
  // Within its fresh age the same empty answer is the warehouse's own.
  stale = false;
  const fresh = await loadModuleAvailability("store");
  for (const href of ["/overview", "/stores"]) expect(fresh.unconfirmed ?? [], href).not.toContain(href);
});

it("checks each unobserved relation on its own, cached as an observation, so a failed check leaves only its reports unconfirmed", async () => {
  const failing = "rpt_subscriptions_performance_daily";
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({ sources: [] });
  query.mockImplementation(async (request: { name: string; sql: string; params: { value: unknown }[] }) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: allColumns };
    if (request.name === "module_store_coverage" && request.sql.includes(table(failing)))
      throw new WarehouseError("deadline_exceeded");
    return { rows: [] };
  });
  query.mockClear();
  const ready = await loadModuleAvailability("store");
  const checks = query.mock.calls
    .map(([request]) => request as { name: string; sql: string; cache?: unknown })
    .filter((request) => request.name === "module_store_coverage");
  expect(checks.length).toBeGreaterThan(1);
  expect(new Set(checks.map((check) => check.sql)).size).toBe(checks.length);
  for (const check of checks) {
    expect(check.sql.match(/`[^`]+`/g), check.sql).toHaveLength(1);
    expect(check.cache).toBe(CACHE_POLICY.observation);
  }
  const reading = appConfig.nav.flatMap((item) => [
    ...(item.requirement?.relation === failing ? [item.href] : []),
    ...Object.entries(item.sections ?? {}).flatMap(([key, source]) =>
      source.relation === failing ? [item.href + "#" + key] : [],
    ),
  ]);
  expect(reading.length).toBeGreaterThan(0);
  for (const href of reading) {
    expect(ready.unknown, href).toContain(href);
    expect(ready.missing[href], href).toBeUndefined();
  }
  expect(ready.missing["/fulfillment"]).toBeTruthy();
});

it("checks a partitioned relation's recent partitions first, and all its history only when they have no rows", async () => {
  const partitioned = "rpt_subscriptions_performance_daily";
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({ sources: [] });
  const columns = [...allColumns, { table_name: partitioned, column_name: "date", partition_type: "DATE" }];
  const checks = () =>
    query.mock.calls
      .map(([request]) => request as { name: string; sql: string; cache?: unknown })
      .filter((request) => request.sql.includes(table(partitioned)) && request.name !== "module_columns");
  const answer = (recentRows: boolean) =>
    query.mockImplementation(async (request: { name: string; sql: string }) => {
      if (request.name === "module_columns") return { rows: columns };
      if (request.name === "module_store_recent_coverage") return { rows: recentRows ? [{ present: 1 }] : [] };
      return { rows: [] };
    });
  answer(true);
  query.mockClear();
  const active = await loadModuleAvailability("store");
  expect(checks().map((check) => check.name)).toEqual(["module_store_recent_coverage"]);
  expect(checks()[0]?.sql).toContain(
    `WHERE sm_store_id = @store_id AND date >= DATE_SUB(CURRENT_DATE(), INTERVAL 92 DAY) LIMIT 1`,
  );
  expect(checks()[0]?.cache).toBe(CACHE_POLICY.observation);
  expect(active.missing["/subscriptions#subscriptions"]).toBeUndefined();
  // No recent rows say nothing about older ones, so the whole history decides.
  answer(false);
  query.mockClear();
  const dormant = await loadModuleAvailability("store");
  expect(checks().map((check) => check.name)).toEqual(["module_store_recent_coverage", "module_store_coverage"]);
  expect(checks()[1]?.sql).not.toContain("CURRENT_DATE");
  expect(dormant.missing["/subscriptions#subscriptions"]).toBeTruthy();
});

it("hides data only on a confirmed miss", async () => {
  const ready = {
    missing: { "/fulfillment": "No fulfillment data.", "/inventory": "Not published." },
    unknown: [],
    unconfirmed: ["/fulfillment"],
  };
  expect(await confirmedMiss(ready, "/overview")).toBeNull();
  expect(await confirmedMiss(ready, "/inventory")).toBe("Not published.");
  // A stale observation: the report's own queries found rows, or were not asked.
  expect(await confirmedMiss(ready, "/fulfillment")).toBeNull();
  expect(await confirmedMiss(ready, "/fulfillment", async () => false)).toBeNull();
  expect(
    await confirmedMiss(ready, "/fulfillment", async () => {
      throw new WarehouseError("deadline_exceeded");
    }),
  ).toBeNull();
  expect(await confirmedMiss(ready, "/fulfillment", async () => true)).toBe("No fulfillment data.");
});

it("distinguishes store coverage from open orders before the dictionary observes a store", async () => {
  const report = appConfig.nav.find((item) => item.href === "/fulfillment")?.sections?.fulfillment;
  assert.isDefined(report);
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({
    sources: [
      { dataset: "dataset", relation: report.relation, metadata: "accessible", scope: "unknown", hasData: null },
    ],
  });
  const columns = ["sm_store_id", ...(report.fields ?? [])].map((column_name) => ({
    table_name: report.relation,
    column_name,
  }));
  query.mockImplementation(async (request) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: columns };
    expect(request.sql).toContain("WHERE sm_store_id = @store_id");
    expect(request.sql).not.toContain("WHERE order_fulfillment_status");
    return { rows: request.params[0]?.value === "fulfilled-store" ? [{ present: 1 }] : [] };
  });
  expect((await loadModuleAvailability("fulfilled-store")).missing["/fulfillment"]).toBeUndefined();
  const noFeed = await loadModuleAvailability("no-feed");
  expect(noFeed.missing["/fulfillment#fulfillment"]).toBe(report.emptyReason);
  expect(noFeed.missing["/fulfillment"]).toBeTruthy();
  query.mockImplementation(async (request) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: columns };
    throw new WarehouseError("permission_denied");
  });
  const unknown = await loadModuleAvailability("unverified");
  expect(unknown.unknown).toContain("/fulfillment");
  expect(unknown.missing["/fulfillment"]).toBeUndefined();
});

it("checks every data-backed report for the authorized store and keeps a covered portfolio and subscription list usable", async () => {
  const reports = appConfig.nav.filter((item) => item.group !== "Reference");
  guard.mockResolvedValue(live());
  metadata.mockImplementation(async (storeId: string, relations: string[]) => ({
    // Dictionary evidence names the dataset a role resolves to, as dictionaryIdentity does.
    sources: relations.map((relation) => {
      const [dataset, name] = identity(relation);
      return {
        dataset,
        relation: name,
        hasData: storeId === "full" || (storeId === "partial" && relation === "obt_subscriptions"),
      };
    }),
  }));
  stores.mockResolvedValue([{ id: "full" }, { id: "empty" }]);
  query.mockImplementation(async (request) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: allColumns };
    if (request.name === "module_store_coverage") return { rows: [] };
    expect(request.name).toBe("module_portfolio_coverage");
    // A roster-wide answer is almost always yes: cached, it costs the navigation nothing while it refreshes.
    expect(request.cache).toBe(CACHE_POLICY.observation);
    expect(JSON.parse(request.params[0]?.value)).toEqual(["full", "empty"]);
    return { rows: [{ present: 1 }] };
  });
  expect((await loadModuleAvailability("full")).missing).toEqual({});
  const empty = await loadModuleAvailability("empty");
  for (const report of reports.filter((r) => r.scope !== "all-stores"))
    expect(empty.missing[report.href], report.label).toBeTruthy();
  expect(empty.missing["/stores"]).toBeUndefined();
  expect(empty.missingSources?.["/subscriptions#billing-queue"]).toBe("Subscription data");
  const partial = await loadModuleAvailability("partial");
  expect(partial.missing["/subscriptions"]).toBeUndefined();
  expect(partial.missing["/subscriptions#subscriptions"]).toBeTruthy();
  expect(partial.missing["/subscriptions#subscription-list"]).toBeUndefined();
  query.mockImplementation(async (request) => ({
    rows: request.name === "module_columns" ? allColumns : [],
  }));
  expect((await loadModuleAvailability("empty-portfolio")).missing["/stores"]).toBeTruthy();
});

it("keeps inventory totals and location summaries available when the worklist lacks SKU", async () => {
  const relation = "obt_inventory_positions";
  const fields = [
    "sm_store_id",
    "source_system",
    "inventory_quantity_available",
    "inventory_location_type",
    "is_inventory_default_total_eligible",
    "is_inventory_quantity_eligible",
    "inventory_location_name",
    "inventory_snapshot_at",
  ];
  guard.mockResolvedValue(live("shop"));
  metadata.mockResolvedValue({ sources: [{ dataset: "dataset", relation, hasData: true }] });
  query.mockResolvedValue({ rows: fields.map((column_name) => ({ table_name: relation, column_name })) });
  const { missing } = await loadModuleAvailability("shop");
  expect(missing["/inventory#inventory"]).toContain("sku");
  for (const href of ["/inventory", "/inventory#inventory-locations", "/inventory#inventory-totals"]) {
    expect(missing[href], href).toBeUndefined();
  }
});

it("checks only the published fields of a relation a section reads without needing its rows", async () => {
  const section = appConfig.nav.find((item) => item.href === "/attribution")?.sections?.attribution;
  assert.isDefined(section);
  const signals = section.relation;
  guard.mockResolvedValue(live());
  // The store has valid orders; the dictionary observed no attribution signals for it.
  const evidence = (orders: boolean) => ({
    sources: [
      { dataset: "dataset", relation: "obt_orders", hasData: orders, consistency: "consistent" },
      { dataset: "dataset", relation: signals, hasData: false, consistency: "consistent" },
    ],
  });
  metadata.mockResolvedValue(evidence(true));
  const rowChecks: string[] = [];
  query.mockImplementation(async (request) => {
    if (request.name === "live_availability")
      return { rows: [{ enabled: String(request.params[0]?.value !== "empty") }] };
    if (request.name === "module_columns") return { rows: allColumns };
    rowChecks.push(request.sql);
    return { rows: [] };
  });
  const ready = await loadModuleAvailability("store");
  expect(ready.missing["/attribution#attribution"]).toBeUndefined();
  expect(ready.missing["/attribution"]).toBeUndefined();
  expect(ready.unknown).not.toContain("/attribution#attribution");
  expect(rowChecks.join("\n")).not.toContain(signals);
  // Without valid orders the section has nothing to answer with.
  metadata.mockResolvedValue(evidence(false));
  expect((await loadModuleAvailability("store")).missing["/attribution#attribution"]).toBe(section.emptyReason);
  // The signals must still be published with the fields the section reads.
  metadata.mockResolvedValue(evidence(true));
  query.mockImplementation(async (request) => ({
    rows:
      request.name === "module_columns"
        ? allColumns.filter(
            (column) => !(column.table_name === signals && column.column_name === "sm_marketing_channel"),
          )
        : [],
  }));
  const unpublished = await loadModuleAvailability("store");
  expect(unpublished.missing["/attribution#attribution"]).toBe(
    `Required fields missing from ${signals}: sm_marketing_channel.`,
  );
  expect(unpublished.absent).toContain("/attribution#attribution");
});

it("reads Live from the delivered table, independent of the settled dictionary and cached observations", async () => {
  guard.mockResolvedValue(live());
  query.mockResolvedValue({ rows: [{ enabled: "true" }] });
  expect((await loadModuleAvailability("store-live", "/live")).missing["/live"]).toBeUndefined();
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "live_availability",
      params: [{ name: "store_id", type: "STRING", value: "store-live" }],
    }),
    expect.anything(),
  );
  const lastLiveCall = query.mock.calls.at(-1)?.[0] as { sql: string; cache?: unknown };
  expect(lastLiveCall.cache).toBeUndefined();
  // A store in the delivered table has Live whatever date its rows hold, so midnight before
  // the new day's first build does not disable it.
  expect(lastLiveCall.sql).toContain("rpt_live_executive_summary_hourly");
  expect(lastLiveCall.sql).toContain("sm_store_id = @store_id");
  expect(lastLiveCall.sql).not.toContain("CURRENT_DATE");
  query.mockResolvedValue({ rows: [{ enabled: "false" }] });
  expect((await loadModuleAvailability("store-disabled", "/live")).missing["/live"]).toContain("not enabled");
});

it("marks Live as unpublished only for a confirmed missing Live table", async () => {
  guard.mockResolvedValue(live());
  query.mockRejectedValueOnce(new WarehouseError("not_found", { reason: "relation_not_found" }));
  const unpublished = await loadModuleAvailability("store-no-live", "/live");
  expect(unpublished.missing["/live"]).toContain("not published");
  expect(unpublished.unknown).not.toContain("/live");

  query.mockRejectedValueOnce(new WarehouseError("deadline_exceeded"));
  const timedOut = await loadModuleAvailability("store-timeout", "/live");
  expect(timedOut.missing["/live"]).toBeUndefined();
  expect(timedOut.unknown).toContain("/live");
});

it.each([
  new WarehouseError("not_found"),
  new WarehouseError("not_found", { job: { projectId: "project", location: "US", jobId: "job" } }),
  new WarehouseError("not_found", { relation: "project.dataset.dependency" }),
])("keeps Live availability unknown for an unrelated lookup failure (%#)", async (error) => {
  guard.mockResolvedValue(live());
  query.mockRejectedValueOnce(error);
  const result = await loadModuleAvailability("store-lookup-failed", "/live");
  expect(result.missing["/live"]).toBeUndefined();
  expect(result.unknown).toContain("/live");
});

it("does not attribute a missing portfolio roster to the Live table", async () => {
  guard.mockResolvedValue(live());
  stores.mockRejectedValueOnce(new WarehouseError("not_found", { reason: "relation_not_found" }));
  const result = await loadModuleAvailability("store-no-roster", "/live", true);
  expect(result.missing["/live"]).toBeUndefined();
  expect(result.unknown).toContain("/live");
});

it("runs Live availability in parallel with Core readiness checks and caches sidebar checks on non-Live routes", async () => {
  guard.mockResolvedValue(live());
  metadata.mockResolvedValue({ sources: [] });
  let releaseLive!: () => void;
  const liveGate = new Promise<void>((resolve) => {
    releaseLive = resolve;
  });
  let coreStartedWhileLivePending = false;
  let livePending = false;
  query.mockClear();
  query.mockImplementation(async (request: { name: string }) => {
    if (request.name === "live_availability") {
      livePending = true;
      await liveGate;
      livePending = false;
      return { rows: [{ enabled: "true" }] };
    }
    if (livePending) coreStartedWhileLivePending = true;
    if (request.name === "module_columns") return { rows: allColumns };
    return { rows: [{ present: 1 }] };
  });
  const pending = loadModuleAvailability("store-parallel");
  await vi.waitFor(() => expect(coreStartedWhileLivePending).toBe(true));
  releaseLive();
  const ready = await pending;
  expect(ready.missing["/live"]).toBeUndefined();
  const liveCall = query.mock.calls.find(([req]) => (req as { name: string }).name === "live_availability")?.[0] as {
    cache?: unknown;
  };
  expect(liveCall?.cache).toBe(CACHE_POLICY.liveStatus);
});

it("deduplicates loadLiveAvailability per request between navigation and /live", async () => {
  vi.resetModules();
  vi.doMock("react", async (original) => {
    const actual = await original<typeof import("react")>();
    return {
      ...actual,
      cache: <Args extends unknown[], Result>(fn: (...args: Args) => Result) => {
        const memo = new Map<string, Result>();
        return (...args: Args) => {
          const key = JSON.stringify(args);
          if (memo.has(key)) return memo.get(key) as Result;
          const result = fn(...args);
          memo.set(key, result);
          return result;
        };
      },
    };
  });
  try {
    const mod = await import("./module-readiness.server");
    guard.mockResolvedValue(live());
    metadata.mockResolvedValue({ sources: [] });
    query.mockClear();
    query.mockImplementation(async (request: { name: string }) => {
      if (request.name === "live_availability") return { rows: [{ enabled: "true" }] };
      if (request.name === "module_columns") return { rows: allColumns };
      return { rows: [{ present: 1 }] };
    });
    // Navigation on /live (href=undefined, cacheLive=false) and ReportPage on /live (href="/live") share one query.
    await Promise.all([
      mod.loadModuleAvailability("store-dedup", undefined, false, false),
      mod.loadModuleAvailability("store-dedup", "/live", false),
    ]);
    const liveCalls = query.mock.calls.filter(([req]) => (req as { name: string }).name === "live_availability");
    expect(liveCalls).toHaveLength(1);
    expect((liveCalls[0]?.[0] as { cache?: unknown }).cache).toBeUndefined();
  } finally {
    vi.doUnmock("react");
    vi.resetModules();
  }
});

it("checks the authorized roster for All stores even if the selected store is disabled", async () => {
  guard.mockResolvedValue(live());
  stores.mockResolvedValue([{ id: "off" }, { id: "on" }]);
  query.mockImplementation(async (request) => ({
    rows: [{ enabled: String(request.params[0].value === '["off","on"]') }],
  }));
  expect((await loadModuleAvailability("off", "/live", true)).missing["/live"]).toBeUndefined();
  guard.mockResolvedValue(live("off"));
  expect((await loadModuleAvailability("off", "/live", true)).missing["/live"]).toContain("not enabled");
});
it("treats missing Live evidence as unknown", async () => {
  guard.mockResolvedValue(live());
  query.mockResolvedValue({ rows: [] });
  expect((await loadModuleAvailability("unconfirmed", "/live")).unknown).toContain("/live");
});
