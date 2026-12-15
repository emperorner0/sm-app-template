import { describe, expect, it } from "vitest";
import definitions from "../../../contracts/dashboard-metrics-v1/definitions.json";
import { dependencyIds, metricCompatibility } from "@/lib/metric-binding";
import { formatMultiple, formatPercent } from "@/lib/format";
import { creativeBindings, creativeBinding, creativeChange } from "./metrics";
import type { Creative } from "./queries";
it("binds platform aggregates to the ad source while disclosing the creative population restriction", () => {
  for (const binding of creativeBindings) {
    expect(metricCompatibility(binding, definitions.metrics)).toEqual([]);
    expect(binding.canonical?.underlying_model).toBe("rpt_ad_performance_daily");
    expect(binding.canonical?.metric_time_expression).toBe("date");
    expect(binding.population).toContain("creative identity");
    expect(binding.attribution).toContain("unverified");
  }
  expect(dependencyIds(creativeBinding("roas").canonical?.dependent_metrics ?? null)).toEqual([
    "platform_reported_revenue",
    "total_ad_spend",
  ]);
  expect(creativeBinding("conversions").fields).toEqual(["ad_platform_reported_conversions"]);
  expect(creativeBinding("cpo").calculation).toBe("SUM(ad_spend) / SUM(ad_platform_reported_conversions)");
});

// Only the compared measures matter here.
const creative = (ctr: number, roas: number, baselines: [number, number]) =>
  ({
    ctr,
    roas,
    baselines: baselines.map((value) => ({ ctr: value, roas: value })),
  }) as unknown as Creative;

describe("creative changes", () => {
  it("reads a CTR change in percentage points, never a percent of a percent", () => {
    const delta = creativeChange(creative(0.025, 3, [0.02, 0]), 0, "ctr", formatPercent);
    expect(delta?.display).toBe("+0.50 pts (+25.00%)");
    // A creative's card shows the full change when there is no percentage, as from a zero CTR.
    expect(creativeChange(creative(0.025, 3, [0.02, 0]), 1, "ctr", formatPercent)?.display).toBe(
      "+2.50 pts (zero baseline)",
    );
  });

  it("keeps every other measure's change in its own format, and none without a slot", () => {
    expect(creativeChange(creative(0.025, 3, [2, 0]), 0, "roas", formatMultiple)?.display).toBe("+1.00x (+50.00%)");
    expect(creativeChange(creative(0.025, 3, [2, 0]), null, "ctr", formatPercent)).toBeUndefined();
  });
});
