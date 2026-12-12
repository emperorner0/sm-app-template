import Link from "next/link";
import { channelName, withParams, type SearchParams } from "@/lib/filters";
import { formatMeasure, formatMoney, formatMonth, formatPercent } from "@/lib/format";
import { SectionHeader } from "@/components/patterns/section-header";
import { cohortValue } from "./matrix";
import { COHORT_MONTHS, cohortMonths } from "./filters";
import type { RetentionRowData } from "./rows";

export const CHECKPOINTS = ["1", "3", "6", "9"] as const;
type Age = (typeof CHECKPOINTS)[number];

/** Index calendar months, not the rows that happened to arrive. A missing cohort stays in its slot. */
export function cohortCheckpoint(rows: RetentionRowData[], channel: string, asOf: string, age: Age) {
  const end = COHORT_MONTHS - Number(age);
  const byMonth = new Map(
    rows
      .filter((row) => row.channel === channel && row.month_age === BigInt(age))
      .map((row) => [row.cohort_month, row]),
  );
  return cohortMonths(asOf)
    .slice(Math.max(0, end - 6), end)
    .map((month) => {
      const row = byMonth.get(month);
      return { month, row, rate: row ? cohortValue(row, "retention") : null };
    });
}

export function CohortCheckpoint({
  rows,
  channel,
  asOf,
  age,
  currency,
  params,
}: {
  rows: RetentionRowData[];
  channel: string;
  asOf: string;
  age: Age;
  currency: string | null;
  params: SearchParams;
}) {
  const history = cohortCheckpoint(rows, channel, asOf, age);
  const latest = history.at(-1),
    prior = history.at(-2);
  if (!latest || !prior) return null;
  const points = latest.rate !== null && prior.rate !== null ? (latest.rate - prior.rate) * 100 : null;
  const max = Math.max(0, ...history.map((r) => r.rate ?? 0));
  return (
    <section
      id="cohort-checkpoint"
      aria-labelledby="checkpoint-heading"
      className="scroll-mt-20 space-y-4 rounded-xl border bg-card p-4 tabular-nums shadow-card sm:p-5"
    >
      <SectionHeader
        id="checkpoint-heading"
        title={"Month " + age + " retention · " + channelName(channel)}
        description="Compare acquisition cohorts at the same calendar age."
        actions={
          <nav aria-label="Age at comparison" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
            {CHECKPOINTS.map((a) => (
              <Link
                prefetch={false}
                className="rounded-md px-2 py-1.5 text-sm font-medium hover:bg-accent aria-current:bg-card aria-current:text-primary aria-current:shadow-card"
                key={a}
                aria-current={a === age ? "true" : undefined}
                href={withParams("/retention", params, { age: a }) + "#cohort-checkpoint"}
              >
                Month {a}
              </Link>
            ))}
          </nav>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div>
          <p className="text-sm font-medium">{formatMonth(latest.month)} cohort</p>
          <p className="my-1 text-3xl font-semibold tracking-tight">
            {latest.rate === null ? "No published rate" : formatPercent(latest.rate)}
          </p>
          {latest.rate !== null && latest.row && (
            <p className="text-sm">
              {formatMeasure(latest.row.customers)} of {formatMeasure(latest.row.cohort_size)} returned
            </p>
          )}
          <p className="mt-2 text-sm text-muted-foreground">
            {points === null ? (
              "Change unavailable"
            ) : (
              <span
                className={
                  points > 0 ? "font-semibold text-success" : points < 0 ? "font-semibold text-destructive" : undefined
                }
              >
                {points > 0 ? "+" : ""}
                {points.toFixed(2)} percentage points
              </span>
            )}{" "}
            vs {formatMonth(prior.month)}
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t pt-3">
            {(["revenue", "profit"] as const).map((metric) => (
              <div key={metric}>
                <dt className="text-sm text-muted-foreground">
                  {metric === "revenue" ? "Revenue" : "Gross profit"} / customer
                </dt>
                <dd className="text-xl font-semibold wrap-anywhere">
                  {formatMoney(latest.row ? cohortValue(latest.row, metric) : null, currency)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">
            Cumulative through month {age}. Missing costs can overstate profit.
          </p>
        </div>
        <ol
          className="flex flex-col justify-center gap-2.5"
          aria-label={"Month " + age + " return rates by acquisition month"}
        >
          {history.map(({ month, row, rate }) => (
            <li className="grid grid-cols-[5rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-sm" key={month}>
              <span>{formatMonth(month)}</span>
              <span className="h-4 rounded-sm bg-muted" aria-hidden>
                {rate !== null && max > 0 && (
                  <span
                    className={"block h-full rounded-sm " + (month === latest.month ? "bg-primary" : "bg-primary/45")}
                    style={{ width: Math.max(0, rate / max) * 100 + "%" }}
                  />
                )}
              </span>
              <span className="text-right font-medium">
                {rate === null ? "No data" : formatPercent(rate)}
                {row && <span className="sr-only"> · {formatMeasure(row.cohort_size)} customers</span>}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
