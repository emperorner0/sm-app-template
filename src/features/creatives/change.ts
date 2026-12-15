import "server-only";
import { adChangeFormat } from "@/components/patterns/ad-kpis";
import { kpiDelta } from "@/components/patterns/kpi-delta";
import { CREATIVE_POLARITY, type CreativeMeasure } from "./metrics";
import type { Creative } from "./queries";

/** One creative's change on one measure against the slot's period, or nothing when the slot shows no changes. */
export function creativeChange<M extends CreativeMeasure>(
  creative: Creative,
  slot: 0 | 1 | null,
  measure: M,
  format: (value: Creative[M]) => string,
) {
  if (slot === null) return undefined;
  type Value = NonNullable<Creative[M]>;
  // Each measure is one type in every period; TypeScript cannot narrow an indexed access to it.
  return kpiDelta<Value>(
    creative[measure] as Value | null,
    creative.baselines[slot][measure] as Value | null,
    format,
    CREATIVE_POLARITY[measure],
    undefined,
    adChangeFormat(measure, format),
  );
}
