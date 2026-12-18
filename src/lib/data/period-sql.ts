/**
 * Up to three periods compared in one pass over the same rows: the selected
 * range (@start_date to @end_date) and, when @compare / @compare_b, the first
 * and second comparison periods (@baseline_from to @baseline_to, @second_from
 * to @second_to). Comparison views select with these fragments and pass
 * periodParams(), so every view measures periods, and their coverage for
 * coverageIssue(), the same way. Each view keeps its own WHERE clause, which
 * can filter a partition column more precisely; the windows are an OR of
 * bounded ranges, never the span between the earliest and latest date.
 */
import { z } from "zod";
import { bq } from "./decode";
import type { QueryParameter } from "./bigquery-rest.server";
import type { DateRange } from "@/lib/filters";

export function periodParams(
  range: DateRange,
  baseline: DateRange | null,
  second: DateRange | null = null,
): QueryParameter[] {
  return [
    { name: "start_date", type: "DATE", value: range.from },
    { name: "end_date", type: "DATE", value: range.to },
    { name: "compare", type: "BOOL", value: baseline !== null },
    { name: "baseline_from", type: "DATE", value: baseline?.from ?? range.from },
    { name: "baseline_to", type: "DATE", value: baseline?.to ?? range.to },
    { name: "compare_b", type: "BOOL", value: second !== null },
    { name: "second_from", type: "DATE", value: second?.from ?? range.from },
    { name: "second_to", type: "DATE", value: second?.to ?? range.to },
  ];
}

/**
 * Half-open bounds on a DATETIME column. The same instants as
 * `DATE(column) BETWEEN` the period dates, with the column left bare so a
 * partition filter can prune. `column` is a fixed identifier written in the view.
 */
export function dateTimeWindow(column: string, from: string, to: string): string {
  return `${column} >= DATETIME(${from}) AND ${column} < DATETIME(DATE_ADD(${to}, INTERVAL 1 DAY))`;
}

/** Grouping fragments for `day`, the SQL for each row's calendar date, such as `date`. */
export function periodSql(day: string) {
  const selected = `${day} BETWEEN @start_date AND @end_date`;
  const compared = `@compare AND ${day} BETWEEN @baseline_from AND @baseline_to`;
  const second = `@compare_b AND ${day} BETWEEN @second_from AND @second_to`;
  const windows = { "": selected, previous_: compared, second_: second } satisfies Record<PeriodPrefix, string>;
  const latest = (prefix: string) =>
    PERIOD_PREFIXES.map((period) => `MAX(IF(${windows[period]}, ${day}, NULL)) AS ${prefix}${period}latest_date`).join(
      ",\n        ",
    );
  return {
    /** The selected-period predicate alone, for a count or sum written by hand. */
    selected,
    /** The first comparison period's predicate, already gated on @compare. */
    compared,
    /** The second comparison period's predicate, already gated on @compare_b. */
    second,
    /** Rows in any period, for a WHERE clause; filter a partition column directly where you can. */
    rows: `((${selected}) OR (${compared}) OR (${second}))`,
    /**
     * Any period on a DATETIME partition column. Use this in WHERE and keep
     * `DATE(column)` in `sum` and `latest`, so both sides name one window.
     */
    dateTimeRows: (column: string) =>
      `((${dateTimeWindow(column, "@start_date", "@end_date")}) OR (@compare AND ${dateTimeWindow(column, "@baseline_from", "@baseline_to")}) OR (@compare_b AND ${dateTimeWindow(column, "@second_from", "@second_to")}))`,
    /** `column` summed in each period, as `name`, `previous_name` and `second_name`. */
    sum: (column: string, name: string) =>
      `SUM(IF(${selected}, ${column}, NULL)) AS ${name},\n        SUM(IF(${compared}, ${column}, NULL)) AS previous_${name},\n        SUM(IF(${second}, ${column}, NULL)) AS second_${name}`,
    /**
     * Each group's latest date with rows in each period, as `group_` columns; above the
     * grouping, select PERIOD_COVERAGE or coverageRollup() for the dates across groups.
     */
    latest: latest("group_"),
    /** The same dates under the names coverageIssue() reads, for a query whose rows are not combined again. */
    latestDates: latest(""),
  };
}

/** Each period's column prefix, in period order: the selection, the first comparison, the second. */
export const PERIOD_PREFIXES = ["", "previous_", "second_"] as const;
export type PeriodPrefix = (typeof PERIOD_PREFIXES)[number];

/** The column `sum()` writes for `name` in a comparison slot: `previous_name` (first) or `second_name` (second). */
export function slotColumn<N extends string>(slot: 0 | 1, name: N): `previous_${N}` | `second_${N}` {
  return slot === 0 ? `previous_${name}` : `second_${name}`;
}

type PeriodColumn<N extends string, P extends string> = `${P}${N}` | `${P}previous_${N}` | `${P}second_${N}`;

/**
 * The columns `sum()` writes for each name, in period order: `name`,
 * `previous_name`, `second_name`. A `prefix` names a derived set, such as a
 * window total's `total_name`, `total_previous_name` and `total_second_name`.
 */
export function periodColumns<const N extends string, const P extends string = "">(
  names: readonly N[],
  prefix: P = "" as P,
): PeriodColumn<N, P>[] {
  return names.flatMap((name) => [`${prefix}${name}`, `${prefix}previous_${name}`, `${prefix}second_${name}`] as const);
}

/** Row fields for `periodColumns()`, each decoded the same way, so a row schema names every period a query sums. */
export function periodFields<const N extends string, D, const P extends string = "">(
  names: readonly N[],
  decoder: D,
  prefix: P = "" as P,
): Record<PeriodColumn<N, P>, D> {
  return Object.fromEntries(periodColumns(names, prefix).map((column) => [column, decoder])) as Record<
    PeriodColumn<N, P>,
    D
  >;
}

/** Each period's latest date with rows: the columns periodSql().latestDates writes and coverageIssue() reads. */
export const COVERAGE_COLUMNS = periodColumns(["latest_date"]);

/**
 * Each period's latest date across rows that carry one: the `group_` columns periodSql().latest
 * writes (`from`), or the plain ones from .latestDates (`from` ""). `over` makes it a window, such as " OVER ()".
 */
export function coverageRollup(from: "group_" | "" = "group_", over = ""): string {
  return COVERAGE_COLUMNS.map((column) => `MAX(${from}${column})${over} AS ${column}`).join(",\n      ");
}

/** Above the grouping: its columns, plus each period's latest date across all groups. */
export const PERIOD_COVERAGE = `* EXCEPT (${COVERAGE_COLUMNS.map((column) => `group_${column}`).join(", ")}),
      ${coverageRollup("group_", " OVER ()")}`;

/** Row fields for the coverage columns, for coverageIssue(). */
export const periodCoverageFields = periodFields(["latest_date"], bq.date().nullable());

/** First day of history for a store, before a report applies its filters. */
export const DATA_START_RELATION = "rpt_executive_summary_daily";
export const DataStartRow = z.object({ data_start: z.iso.date().nullable() });
