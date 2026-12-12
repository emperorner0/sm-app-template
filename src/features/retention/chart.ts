import { buildChartData } from "@/components/charts/chart-data";
import { COHORT_MONTHS, type CohortWindow, type RetentionMetric } from "./filters";
import { retentionMatrix } from "./matrix";
import type { RetentionRowData } from "./rows";

/**
 * Curves and the matrix share values, denominators, age eligibility and missing-value handling.
 * A curve needs two elapsed ages, so the window counts only cohorts past their first month; the matrix keeps them all.
 */
export function retentionChart(
  rows: RetentionRowData[],
  channel: string,
  metric: RetentionMetric,
  asOf: string,
  window: CohortWindow,
  currency: string | null,
) {
  const cohorts = retentionMatrix(rows, channel, metric, asOf, currency)
    .filter((cohort) => cohort.cells.filter((cell) => cell.state !== "immature").length >= 2)
    .slice(window === "recent" ? -6 : 0, window === "recent" ? undefined : 6);
  const focus = cohorts.findLast((cohort) => cohort.cells.filter((cell) => cell.value !== null).length >= 2);
  const series = cohorts.map((cohort, index) => ({
    key: `cohort_${index}`,
    label: cohort.label,
    emphasized: cohort === focus,
    color: `var(--chart-${index + 1})`,
  }));
  const chart = buildChartData(
    Array.from({ length: COHORT_MONTHS }, (_, age) => ({
      label: `Month ${age}`,
      values: Object.fromEntries(
        cohorts.map((cohort, index) => {
          const cell = cohort.cells[age];
          return [`cohort_${index}`, { value: cell?.value ?? null, display: cell?.display ?? "No data" }];
        }),
      ),
    })).filter((_, age) => cohorts.some((cohort) => cohort.cells[age]?.state !== "immature")),
  );
  return { ...chart, series };
}
