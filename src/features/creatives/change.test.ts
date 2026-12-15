import { describe, expect, it } from "vitest";
import { formatMultiple, formatPercent } from "@/lib/format";
import { creativeChange } from "./change";
import type { Creative } from "./queries";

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
