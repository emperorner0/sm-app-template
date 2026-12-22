import { assert, expect, it, vi } from "vitest";
import { setQueryCacheEnabled } from "@/lib/data/query-cache.server";
import { appConfig, type NavItem } from "@/app.config";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "../../../tests/helpers/live";
import { AdRow, DEPTH_BUCKETS, MAX_ADS } from "./rows";
import { MAX_HEALTH_ROWS, MAX_TAG_ROWS, MAX_TAGS_PER_REASON } from "./health-rows";

/** Where the fake data dictionary documents the experimental models: a name no transformed dataset predicts. */
const EXPERIMENTAL = "journeys_lane_b";
const filters = { storeId: "shop & branch", range: { from: "2026-11-01", to: "2026-11-30" } };
const health = { ...filters, renewals: "exclude" as const };
const model = { ...health, dimension: "ad" as const, minValues: 2 };
const view = (href: string) => appConfig.nav.find((item) => item.href === href);
const baselines = [{ from: "2026-10-02", to: "2026-10-31" }, null] as const;
// Attribution health is its own report; its sections are checked beside the multi-touch ones.
const sections: NonNullable<NavItem["sections"]> = {
  ...view("/multi-touch-attribution")?.sections,
  ...view("/attribution-health")?.sections,
};

async function load() {
  const queries = await import("./queries");
  return {
    health: () =>
      Promise.all([
        queries.getHealth(health, [...baselines]),
        queries.getHealthTags(health),
        queries.getExamples(health, "unmatched_tags"),
      ]),
    "mta-compare": () => queries.getComparison(health),
    "health-spend": () => queries.getSpend(filters),
    "mta-model": () => Promise.all([queries.getDepth(model), queries.getCredit(model)]),
    "mta-days": () => queries.getDays(model),
    "mta-ads": () => queries.getAds(filters),
  } as const;
}

it("reads each section's declared fields from the documented experimental dataset, scoped and bound", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const loaders = await load();
  expect(Object.keys(sections).sort()).toEqual(Object.keys(loaders).sort());
  for (const [key, loader] of Object.entries(loaders)) {
    const before = fake.submitted().length;
    await loader();
    const reads = fake
      .submitted()
      .slice(before)
      .filter((query) => query.labels.sm_query !== "experimental_dataset");
    const source = sections[key];
    assert.isDefined(source, key);
    expect(reads.length, key).toBeGreaterThan(0);
    for (const query of reads) {
      const tables = [...query.query.matchAll(/`[^\s`]+\.([^\s`]+)\.([\w]+)`/g)];
      // The experimental model from the documented dataset, and any transformed relation the section also requires.
      const also = (source.alsoRequires ?? []).map((relation) => relation.relation);
      expect(
        new Set(tables.map((match) => (also.includes(match[2] ?? "") ? match[2] : `${match[1]}.${match[2]}`))),
        key,
      ).toEqual(new Set([`${EXPERIMENTAL}.${source.relation}`, ...also]));
      // A fixed-store deployment needs the bound predicate on every source, including nested reads.
      expect(query.query.match(/\bsm_store_id\s*=\s*@store_id\b/g), key).toHaveLength(tables.length);
      expect(query.queryParameters).toContainEqual({
        name: "store_id",
        parameterType: { type: "STRING" },
        parameterValue: { value: filters.storeId },
      });
      // Every bound parameter is used and every used parameter is bound.
      expect(new Set(query.queryParameters.map((param) => param.name)), key).toEqual(
        new Set([...query.query.matchAll(/@(\w+)/g)].map((match) => match[1])),
      );
      if (key === "mta-model" || key === "mta-days") {
        expect(query.queryParameters).toContainEqual({
          name: "min_values",
          parameterType: { type: "INT64" },
          parameterValue: { value: "2" },
        });
      }
    }
    // The section's readiness fields are the fields its statements read.
    const read = new Set(reads.flatMap((query) => query.query.match(/\b[a-z_][a-z_0-9]*\b/gi) ?? []));
    const declared = [
      ...(source.fields ?? []),
      ...(source.alsoRequires ?? []).flatMap((relation) => relation.fields ?? []),
    ];
    for (const field of declared) expect(read, `${key} declares unused field ${field}`).toContain(field);
  }
});

it("never caches individual orders returned for Compare and Health examples", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  setQueryCacheEnabled(true);
  const { getComparison, getExamples } = await import("./queries");
  for (let i = 0; i < 2; i++) {
    await getComparison(health);
    await getExamples(health, "untagged");
  }
  const calls = fake
    .submitted()
    .map((call) => call.labels.sm_query)
    .filter((name) => name?.startsWith("mta_"));
  expect(calls).toEqual(["mta_compare", "mta_examples", "mta_compare", "mta_examples"]);
});

it("names each source by the dataset its section reads, so the data dictionary finds its published date", async () => {
  const pages = [
    [await import("./page"), "/multi-touch-attribution", {}],
    [await import("./page"), "/multi-touch-attribution", { view: "compare" }],
    [await import("./health-page"), "/attribution-health", {}],
  ] as const;
  for (const [page, href, params] of pages) {
    const report = await page.default({ searchParams: Promise.resolve(params) });
    const { sources } = report.props as { sources: { relation: string }[] };
    const declared = new Set(
      Object.values(view(href)?.sections ?? {}).flatMap((section) =>
        [section, ...(section.alsoRequires ?? [])].map((part) =>
          "dataset" in part && part.dataset ? `${part.dataset}.${part.relation}` : part.relation,
        ),
      ),
    );
    expect(sources.length).toBeGreaterThan(1);
    for (const { relation } of sources) expect(declared, href).toContain(relation);
  }
});

it("reads the chosen dimension's struct fields, never one named by the browser", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const { getCredit } = await import("./queries");
  await getCredit({ ...health, dimension: "landing_page", minValues: 1 });
  const query = fake.submitted().find((call) => call.labels.sm_query === "mta_credit")?.query ?? "";
  expect(query).toContain("dimension_value.landing_page AS touch_value");
  expect(query).toContain("sm_is_purchase_attributable_by.landing_pages AS attributable");
  // At a minimum of 1, an attributable journey whose distinct count is 0 still counts, as in health.
  expect(query).toContain("(distinct_values >= @min_values OR @min_values <= 1)");
  expect(query).toContain("unique_dimension_value_count.landing_pages AS distinct_values");
  expect(query).not.toContain("marketing_channel");
});

it("marks the ad list partial past MAX_ADS and keeps what matched no ad apart from it", async () => {
  const fields = Object.keys(AdRow.shape).map((name) => ({ name, type: "STRING" }));
  const rows = Array.from({ length: MAX_ADS + 1 }, (_, index) => ({
    platform: index ? "meta_ads" : null,
    ad_id: index ? String(index) : null,
    spend: "1",
    ad_count: String(MAX_ADS + 1),
  }));
  await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse(fields, rows)),
  });
  const { getAds } = await import("./queries");
  const ads = await getAds(filters);
  expect(ads.rows).toHaveLength(MAX_ADS);
  expect(ads.unmatched).toMatchObject({ ad_id: null, spend: "1" });
  expect(ads.truncated).toBe(true);
});

it("returns every depth bucket, from 0 to the cap", async () => {
  const fields = [
    { name: "distinct_values", type: "INTEGER" },
    { name: "purchases", type: "INTEGER" },
    { name: "can_differ", type: "INTEGER" },
    { name: "revenue", type: "NUMERIC" },
  ];
  const rows = Array.from({ length: DEPTH_BUCKETS }, (_, index) => ({
    distinct_values: String(index),
    purchases: "1",
    can_differ: "0",
    revenue: "1",
  }));
  await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse(fields, rows)),
  });
  const { getDepth } = await import("./queries");
  await expect(getDepth({ ...model, minValues: 1 })).resolves.toHaveLength(DEPTH_BUCKETS);
});

it("reports a model the data dictionary does not document in one dataset as not published", async () => {
  for (const datasets of [[], ["sm_experimental", EXPERIMENTAL]]) {
    const fake = await goLive({
      submit: (call) => (isExperimentalLookup(call) ? documentedIn(...datasets) : rowsResponse([], [])),
    });
    const { getHealth } = await import("./queries");
    await expect(getHealth(health, [null, null])).rejects.toMatchObject({
      kind: "not_found",
      title: "Purchase journeys are not published",
    });
    expect(fake.submitted().map((query) => query.labels.sm_query)).toEqual(["experimental_dataset"]);
  }
});

it("scopes both dispatcher and direct live calls in a fixed-store deployment", async () => {
  const fake = await goLive({ submit: () => rowsResponse([], []) });
  vi.stubEnv("APP_STORE_ID", "other");
  const { getHealth } = await import("./queries");
  const { queryAds } = await import("./bigquery");
  await expect(getHealth(health, [null, null])).rejects.toThrow("This store is not available");
  await expect(queryAds(filters)).rejects.toThrow("This store is not available");
  expect(fake.calls).toHaveLength(0);
});

it("counts health in one scan of valid Online DTC orders, each comparison period and the renewal choice bound", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const { getHealth } = await import("./queries");
  await getHealth(health, [...baselines]);
  await getHealth({ ...health, renewals: "include" }, [null, null]);
  const [query, included, ...more] = fake.submitted().filter((call) => call.labels.sm_query === "mta_health");
  assert.isDefined(query);
  assert.isDefined(included);
  expect(more).toHaveLength(0);
  const param = (name: string, from = query) =>
    from.queryParameters.find((item) => item.name === name)?.parameterValue.value;
  expect([param("start_date"), param("end_date")]).toEqual([filters.range.from, filters.range.to]);
  expect([param("compare"), param("baseline_from"), param("baseline_to")]).toEqual([
    "true",
    "2026-10-02",
    "2026-10-31",
  ]);
  expect(param("compare_b")).toBe("false");
  // Renewals are left out by default and in only when chosen, as a bound BOOL.
  expect([param("include_renewals"), param("include_renewals", included)]).toEqual(["false", "true"]);
  expect(query.query).toContain(
    "IFNULL(o.sm_valid_order_index > 1 AND o.is_recurring_subscription_order, FALSE) AS renewal",
  );
  expect(query.query).toContain("@include_renewals OR NOT renewal AS in_scope");
  // One row per purchase before anything is counted, one reason per order in priority order, untracked ones included.
  expect(query.query).toContain("GROUP BY order_key HAVING COUNTIF(is_purchase) > 0");
  expect(query.query).toMatch(
    /THEN 'creditable'\s+WHEN COUNTIF\(NOT is_purchase\) = 0 THEN 'purchase_only'\s+WHEN LOGICAL_OR\(NOT is_purchase AND channel_touch\) THEN 'email_sms_only'\s+WHEN LOGICAL_OR\(NOT is_purchase AND unmatched\) THEN 'unmatched_tags'\s+WHEN LOGICAL_OR\(NOT is_purchase AND excluded\) THEN 'excluded_channel'\s+ELSE 'untagged'/,
  );
  expect(query.query).toContain("IFNULL(p.reason, 'not_tracked') AS reason");
  // (not set) and empty tags are no tags, so a touch carrying only them is untagged.
  expect(query.query).toContain("NULLIF(NULLIF(LOWER(TRIM(attribution_metadata.event_utm_source)), ''), '(not set)')");
  expect(query.query).toContain("o.sm_channel='online_dtc' AND o.is_order_sm_valid AND o.sm_order_key IS NOT NULL");
  // Every order makes the total; only tracked orders make the source and day rows.
  expect(query.query).toContain("GROUP BY GROUPING SETS ((), (source_key), (order_date, source_key))");
  expect(query.query).toContain("IF(tracked, IFNULL(source_system, '(none)'), NULL) AS source_key");
  // Both tables are read only inside the periods, scoped to the store.
  expect(query.query.match(/sm_store_id = @store_id/g)).toHaveLength(2);
});

it("lists each tagged reason's largest tags plus one, over the selected dates only", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const { getHealthTags } = await import("./queries");
  await getHealthTags(health);
  const query = fake.submitted().find((call) => call.labels.sm_query === "mta_health_tags");
  assert.isDefined(query);
  const param = (name: string) => query.queryParameters.find((item) => item.name === name)?.parameterValue.value;
  expect([param("compare"), param("compare_b"), param("include_renewals")]).toEqual(["false", "false", "false"]);
  expect(query.query).toContain(`<= ${MAX_TAGS_PER_REASON + 1}`);
  expect(query.query).toContain("COUNT(*) OVER (PARTITION BY reason) AS tags");
  expect(query.query).toContain(
    "((o.reason = 'unmatched_tags' AND t.unmatched) OR (o.reason = 'excluded_channel' AND t.excluded))",
  );
});

it("fails a tags result past its bound rather than listing part of it", async () => {
  const fields = [{ name: "reason", type: "STRING" }];
  const rows = Array.from({ length: MAX_TAG_ROWS + 1 }, () => ({ reason: "unmatched_tags" }));
  await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse(fields, rows)),
  });
  const { getHealthTags } = await import("./queries");
  await expect(getHealthTags(health)).rejects.toMatchObject({ kind: "result_too_large" });
});

it("splits Online DTC spend by level, crediting per ad or lowest id over the dates", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const { getSpend } = await import("./queries");
  await getSpend(filters);
  const query = fake.submitted().find((call) => call.labels.sm_query === "mta_health_spend");
  assert.isDefined(query);
  expect(query.query).toContain("sm_channel = 'online_dtc'");
  expect(query.query).toContain("waterfall_level, COALESCE(ad_id, ad_group_id, ad_campaign_id)");
  expect(query.query).not.toMatch(/GROUP BY[^)]*\bdate\b/);
  expect(query.queryParameters.map((item) => item.name).toSorted()).toEqual(["from", "store_id", "to"]);
});

it("fails a result past the bounded health rows rather than totalling part of it", async () => {
  const fields = [{ name: "kind", type: "STRING" }];
  const rows = Array.from({ length: MAX_HEALTH_ROWS + 1 }, () => ({ kind: "day" }));
  await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse(fields, rows)),
  });
  const { getHealth } = await import("./queries");
  await expect(getHealth(health, [null, null])).rejects.toMatchObject({ kind: "result_too_large" });
});
