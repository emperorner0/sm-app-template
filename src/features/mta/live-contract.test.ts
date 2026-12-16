import { assert, expect, it, vi } from "vitest";
import { appConfig } from "@/app.config";
import { documentedIn, goLive, isExperimentalLookup, rowsResponse } from "../../../tests/helpers/live";
import { AdRow, DEPTH_BUCKETS, MAX_ADS } from "./rows";

/** Where the fake data dictionary documents the experimental models: a name no transformed dataset predicts. */
const EXPERIMENTAL = "journeys_lane_b";
const filters = { storeId: "shop & branch", range: { from: "2026-11-01", to: "2026-11-30" } };
const model = { ...filters, dimension: "ad" as const, minValues: 2 };
const sections = appConfig.nav.find((item) => item.href === "/multi-touch-attribution")?.sections ?? {};

async function load() {
  const queries = await import("./queries");
  return {
    "mta-health": () => queries.getHealth(filters),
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
      expect(new Set(tables.map((match) => `${match[1]}.${match[2]}`)), key).toEqual(
        new Set([`${EXPERIMENTAL}.${source.relation}`]),
      );
      expect(query.query).toContain("sm_store_id = @store_id");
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
    for (const field of source.fields ?? []) expect(read, `${key} declares unused field ${field}`).toContain(field);
  }
});

it("reads the chosen dimension's struct fields, never one named by the browser", async () => {
  const fake = await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse([], [])),
  });
  const { getCredit } = await import("./queries");
  await getCredit({ ...filters, dimension: "landing_page", minValues: 1 });
  const query = fake.submitted().find((call) => call.labels.sm_query === "mta_credit")?.query ?? "";
  expect(query).toContain("dimension_value.landing_page AS touch_value");
  expect(query).toContain("sm_is_purchase_attributable_by.landing_pages AS attributable");
  // At a minimum of 1, an attributable journey whose distinct count is 0 still counts, as in health.
  expect(query).toContain("(distinct_values >= @min_values OR @min_values <= 1)");
  expect(query).toContain("unique_dimension_value_count.landing_pages AS distinct_values");
  expect(query).not.toContain("marketing_channel");
});

it("returns at most MAX_ADS ads and marks a longer list partial", async () => {
  const fields = Object.keys(AdRow.shape).map((name) => ({ name, type: "STRING" }));
  const rows = Array.from({ length: MAX_ADS + 1 }, (_, index) => ({
    platform: "meta_ads",
    ad_id: String(index),
    spend: "1",
    ad_count: String(MAX_ADS + 1),
  }));
  await goLive({
    submit: (call) => (isExperimentalLookup(call) ? documentedIn(EXPERIMENTAL) : rowsResponse(fields, rows)),
  });
  const { getAds } = await import("./queries");
  const ads = await getAds(filters);
  expect(ads.rows).toHaveLength(MAX_ADS);
  expect(ads.truncated).toBe(true);
});

it("returns every depth bucket, from 0 to the cap", async () => {
  const fields = [
    { name: "distinct_values", type: "INTEGER" },
    { name: "purchases", type: "INTEGER" },
    { name: "revenue", type: "NUMERIC" },
  ];
  const rows = Array.from({ length: DEPTH_BUCKETS }, (_, index) => ({
    distinct_values: String(index),
    purchases: "1",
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
    await expect(getHealth(filters)).rejects.toMatchObject({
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
  await expect(getHealth(filters)).rejects.toThrow("This store is not available");
  await expect(queryAds(filters)).rejects.toThrow("This store is not available");
  expect(fake.calls).toHaveLength(0);
});
