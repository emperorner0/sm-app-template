import { assert, expect, it } from "vitest";
import { appConfig } from "@/app.config";
import { resetQueryCache, setQueryCacheEnabled } from "@/lib/data/query-cache.server";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "../../../tests/helpers/live";
import { LIST_ROWS, modules, type CommerceModule } from "./modules";
import { getCommerceRows, getWorklistOptions } from "./queries";
import { NO_VALUE, NO_WORKLIST_FILTERS } from "./worklist-filters";

/** Where the fake data dictionary documents the experimental models: a name no transformed dataset predicts. */
const EXPERIMENTAL = "journeys_lane_b";

it("submits each commerce section with its declared warehouse sources and bound filters", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const filters = { storeId: "shop & branch", range: { from: "2026-10-01", to: "2026-10-28" } };
  const requirements = new Map(appConfig.nav.flatMap((report) => Object.entries(report.sections ?? {})));

  for (const key of Object.keys(modules) as CommerceModule[]) {
    const source = requirements.get(key);
    assert.isDefined(source, key);
    await getCommerceRows(key, filters, "America/New_York", filters.range.to);
    const query = fake.submitted().at(-1);
    assert.isDefined(query, key);
    const identifiers = new Set(query.query.match(/\b[a-z_][a-z_0-9]*\b/gi));
    for (const required of [source, ...(source.alsoRequires ?? [])]) {
      for (const field of required.fields ?? [])
        expect(identifiers, key + " requires unused field " + field).toContain(field);
    }
    const reads = [...query.query.matchAll(/`[^\s`]+\.([^\s`]+)\.([\w]+)`/g)];
    expect(new Set(reads.map((match) => match[2])), key).toEqual(
      new Set([source.relation, ...(source.alsoRequires ?? []).map((r) => r.relation)]),
    );
    // Readiness probes the dataset a section declares, so the section must read that one.
    expect(reads.find((match) => match[2] === source.relation)?.[1], key).toBe(
      source.dataset === "experimental" ? EXPERIMENTAL : "sm_transformed_v2",
    );
    const parameters = new Set(query.queryParameters.map((param) => param.name));
    expect(parameters, key).toEqual(new Set([...query.query.matchAll(/@(\w+)/g)].map((match) => match[1])));
  }
  // One read per section, plus the store-free dictionary lookup for the experimental sections.
  const sections = fake.submitted().filter((query) => query.labels.sm_query !== "experimental_dataset");
  expect(sections).toHaveLength(Object.keys(modules).length);
  for (const query of sections) {
    expect(query.query).toContain("sm_store_id = @store_id");
    expect(query.queryParameters).toContainEqual({
      name: "store_id",
      parameterType: { type: "STRING" },
      parameterValue: { value: filters.storeId },
    });
  }
});

it("reads one row past each list's length and returns a longer list as partial; other sections are bounded whole", async () => {
  const fields = [{ name: "label", type: "STRING" }];
  const rows = Array.from({ length: LIST_ROWS + 1 }, (_, i) => ({ label: "row " + i }));
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse(fields, rows)),
  });
  const filters = { storeId: "a", range: { from: "2026-10-01", to: "2026-10-28" } };
  for (const key of Object.keys(modules) as CommerceModule[]) {
    const list = "list" in modules[key];
    const result = getCommerceRows(key, filters, "America/New_York", filters.range.to);
    if (list) await expect(result, key).resolves.toMatchObject({ truncated: true, rows: { length: LIST_ROWS } });
    else await result.catch(() => undefined);
    const query = fake.submitted().at(-1);
    expect(query?.query.includes(`LIMIT ${LIST_ROWS + 1}`), key).toBe(list);
    // A day-by-day section holds at most one row per day of the 28-day range; more is an error.
    if ("daily" in modules[key]) expect(query?.maxResults, key).toBe(28);
  }
});

it("serves a repeated aggregate of the selected range from the query cache and reads lists, live state and counts back from today every time", async () => {
  const fake = await goLive({
    submit: (call) =>
      isExperimentalLookup(call)
        ? documentedIn(EXPERIMENTAL)
        : rowsResponse([{ name: "n", type: "INT64" }], [{ n: "1" }]),
  });
  const filters = { storeId: "a", range: { from: "2026-10-01", to: "2026-10-28" } };
  setQueryCacheEnabled(true);
  try {
    for (const key of Object.keys(modules) as CommerceModule[]) {
      const before = fake.submitted().length;
      await getCommerceRows(key, filters, "America/New_York", filters.range.to);
      await getCommerceRows(key, filters, "America/New_York", filters.range.to);
      const reads = fake
        .submitted()
        .slice(before)
        .filter((query) => query.labels.sm_query !== "experimental_dataset");
      expect(reads, key).toHaveLength("cached" in modules[key] ? 1 : 2);
      // A cached answer is kept by its range, not by the day, so it cannot count back from today.
      if ("cached" in modules[key]) expect(reads[0]?.query, key).not.toMatch(/CURRENT_(DATE|TIMESTAMP)/);
    }
  } finally {
    setQueryCacheEnabled(false);
    resetQueryCache();
  }
});

it("reports the experimental section as not published when the dictionary documents no single dataset", async () => {
  for (const datasets of [[], ["sm_experimental", EXPERIMENTAL]]) {
    const fake = await goLive({
      submit: (call) => (isExperimentalLookup(call) ? documentedIn(...datasets) : rowsResponse([], [])),
    });
    const filters = { storeId: "a", range: { from: "2026-10-01", to: "2026-10-28" } };
    await expect(getCommerceRows("journeys", filters, "America/New_York", filters.range.to)).rejects.toMatchObject({
      kind: "not_found",
      title: "Online purchase journeys is not published",
    });
    expect(fake.submitted().map((query) => query.labels.sm_query)).toEqual(["experimental_dataset"]);
  }
});

it("binds worklist filters as parameters and scopes the roster reads to the store", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  const filters = { storeId: "shop & branch", range: { from: "2026-10-01", to: "2026-10-28" } };
  const typed = "'; DROP TABLE x; --";
  await getCommerceRows("customer-service", filters, "America/New_York", filters.range.to, {
    ...NO_WORKLIST_FILTERS,
    team: typed,
    channel: NO_VALUE,
    search: typed,
  });
  const [worklist] = fake.submitted();
  assert.isDefined(worklist);
  expect(worklist.query).not.toContain(typed);
  expect(worklist.query).toContain("NULLIF(TRIM(ticket_communication_channel), '') IS NULL");
  expect(worklist.queryParameters.map((param) => param.name).sort()).toEqual(["search", "store_id", "team"]);
  for (const list of ["customer-service", "inventory"] as const)
    await getWorklistOptions(list, filters, filters.range.to);
  const rosters = fake.submitted().slice(1);
  expect(rosters).toHaveLength(2);
  for (const query of rosters) {
    expect(query.query).toContain("sm_store_id = @store_id");
    expect(query.queryParameters.map((param) => param.name)).toEqual(["store_id"]);
  }
});

it("serves a repeat view's filter lists from the query cache and reads the records themselves every time", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  const filters = { storeId: "a", range: { from: "2026-10-01", to: "2026-10-28" } };
  resetQueryCache();
  setQueryCacheEnabled(true);
  try {
    for (const list of ["customer-service", "inventory"] as const) {
      const before = fake.submitted().length;
      await getWorklistOptions(list, filters, filters.range.to);
      await getWorklistOptions(list, filters, filters.range.to);
      const options = fake.submitted().slice(before);
      expect(options, list).toHaveLength(1);
      // A cached answer is kept by its store, not by the day, so nothing in it may count back from today.
      expect(options[0]?.query, list).not.toMatch(/CURRENT_(DATE|TIMESTAMP)/);
      // A filter click re-reads only the list: records are never stored.
      await getCommerceRows(list, filters, "America/New_York", filters.range.to);
      await getCommerceRows(list, filters, "America/New_York", filters.range.to);
      expect(fake.submitted().slice(before), list).toHaveLength(3);
    }
  } finally {
    setQueryCacheEnabled(false);
    resetQueryCache();
  }
});
