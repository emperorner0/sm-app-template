import { SectionHeader } from "@/components/patterns/section-header";
import { EmptyState } from "@/components/patterns/data-states";
import { CohortMatrix } from "@/components/patterns/cohort-matrix";
import { ChartCard } from "@/components/charts/chart-card";
import { buildChartData } from "@/components/charts/chart-data";
import { KpiCard } from "@/components/patterns/kpi-card";
import { addDays, datesInRange, weekStart, type DateRange } from "@/lib/filters";
import { formatShare, formatLabel, formatCount, formatDay, formatMonth, formatUtcObservation } from "@/lib/format";
import { modules, waitingTime, type CommerceModule } from "./modules";
import { closedWithoutCloseTime, shopifyUpdatesThrough } from "./worklist";

function count(cell: string | undefined) {
  return cell && /^-?\d+(?:\.0+)?$/.test(cell) ? BigInt(cell.replace(/\.0+$/, "")) : null;
}
function total(rows: string[][], column: number) {
  let result = 0n;
  for (const row of rows) {
    const cell = row[column];
    const value = count(cell);
    if (value === null) return null;
    result += value;
  }
  return result;
}
// Sum daily movements within each selected calendar week. The detail table keeps daily counts.
function weeklyMovements(rows: string[][]) {
  const weeks = new Map<string, { firstDay: string; lastDay: string; days: string[][] }>();
  for (const row of rows.toReversed()) {
    const day = row[0];
    if (!day) continue;
    const key = weekStart(day);
    const week = weeks.get(key) ?? { firstDay: day, lastDay: day, days: [] };
    week.lastDay = day;
    week.days.push(row);
    weeks.set(key, week);
  }
  return Array.from(weeks.values()).map(({ firstDay, lastDay, days }) => {
    const first = formatDay(firstDay);
    const last = formatDay(lastDay);
    const range =
      first === last
        ? first
        : first + "–" + (firstDay.slice(0, 7) === lastDay.slice(0, 7) ? lastDay.slice(8).replace(/^0/, "") : last);
    const partial = days.length < 7 ? range + " (" + days.length + (days.length === 1 ? " day)" : " days)") : undefined;
    return {
      tick: first,
      partial,
      row: [partial ?? range, "", ...[2, 3, 4, 5].map((i) => total(days, i)?.toString() ?? "")],
    };
  });
}
/**
 * Days of the selected period with no published record, wherever they fall, and how many of them
 * are gaps between the first and last published days. A period still in progress (ending within
 * two days of today) counts only through its latest published day, as the Metabase template ends
 * it, so a day not yet published is not missing; a closed period counts through its end. Totals
 * over any missing day are incomplete; a gap also stops opening plus the changes shown from
 * reconciling to closing.
 */
function missingDays(rows: string[][], range: DateRange, today: string) {
  const days = rows
    .map((row) => row[0] ?? "")
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    .sort();
  const published = new Set(days);
  const first = days[0];
  const last = days.at(-1);
  const through = last && last < range.to && range.to >= addDays(today, -2) ? last : range.to;
  const missing = datesInRange({ from: range.from, to: through }).filter((day) => !published.has(day));
  return {
    missing: missing.length,
    gaps: first && last ? missing.filter((day) => day > first && day < last).length : 0,
  };
}
function missingDaysNote(missing: number) {
  return missing === 1
    ? "1 day in this period has no published record, so these totals are incomplete."
    : missing + " days in this period have no published record, so these totals are incomplete.";
}
/** Whether a chart of these rows ends in an "All other channels" bar (topWithRemainder). */
const hasRemainder = (rows: string[][]) => rows.length > 10;
/**
 * A chart's first nine rows, then one "All other channels" row adding up the rest, so the chart
 * keeps every total. Pinned rows (attribution statuses) always keep their own bar.
 */
function topWithRemainder(rows: string[][], columns: number[], pinned: (row: string[]) => boolean = () => false) {
  if (!hasRemainder(rows)) return rows;
  let room = 9 - rows.filter(pinned).length;
  const shown = rows.filter((row) => pinned(row) || room-- > 0);
  const rest = rows.filter((row) => !shown.includes(row));
  const remainder = ["All other channels"];
  for (const column of columns) remainder[column] = total(rest, column)?.toString() ?? "Unknown";
  return [...shown, remainder];
}
const channelNames = (rows: string[][]) =>
  rows.map(([label, ...values]) => [formatLabel(label ?? "Unknown"), ...values]);
const attributionStatuses = ["No signals", "No primary channel", "Conflicting primary channels"];
// Pauses and reactivations can change active balances independently of starts and ends.
export function balanceChanges(rows: string[][], range: DateRange, today: string) {
  const { missing, gaps } = missingDays(rows, range, today);
  const opening = count(rows.find((row) => row[0] === range.from)?.[5]);
  const closing = count(rows[0]?.[1]);
  const starts = total(rows, 2),
    active = total(rows, 3),
    passive = total(rows, 4);
  const other =
    missing || opening === null || closing === null || starts === null || active === null || passive === null
      ? null
      : closing - opening - starts + active + passive;
  return { opening, closing, starts, active, passive, other, missing, gaps };
}

export type Headline = [string, bigint | string | null, string?];

function queueHeadlines(section: "fulfillment-age" | "service-age", row: string[]): Headline[] {
  if (section === "service-age") {
    const [, , backlog, oldest, unassigned] = row;
    return [
      ["Currently open tickets", count(backlog)],
      ["Oldest wait", waitingTime(count(oldest))],
      ["No assigned team", count(unassigned)],
    ];
  }
  const [, , backlog, synced, oldest, units, partial] = row;
  return [
    ["Currently open orders", count(backlog), shopifyUpdatesThrough(synced)],
    ["Oldest wait", waitingTime(count(oldest))],
    ["Known units remaining", count(units)],
    ["Partially fulfilled orders", count(partial)],
  ];
}

export function Headlines({ items }: { items: Headline[] }) {
  return (
    <div
      className={
        items.length === 1
          ? "w-full overflow-hidden rounded-xl border bg-card sm:w-fit sm:min-w-48"
          : "grid divide-y overflow-hidden rounded-xl border bg-card sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] sm:divide-x sm:divide-y-0 sm:[&_[data-slot=kpi-label]]:min-h-10"
      }
    >
      {items.map(([label, value, period]) => (
        <KpiCard
          compact
          key={label}
          label={label}
          value={typeof value === "string" ? value : formatCount(value)}
          period={period}
        />
      ))}
    </div>
  );
}
type Series = { column: number; label: string; color: string; hours?: boolean };
function Plot({
  title,
  rows,
  series,
  axis,
  description,
  dated = false,
  horizontal = false,
  bar = false,
  tableView,
  definition,
  fitLineRange,
  barColors,
  axisLabels,
}: {
  title: string;
  rows: string[][];
  series: Series[];
  axis: string;
  description?: string;
  dated?: boolean;
  horizontal?: boolean;
  bar?: boolean;
  tableView?: React.ReactNode;
  definition?: React.ReactNode;
  fitLineRange?: boolean;
  barColors?: Record<string, string>;
  axisLabels?: string[];
}) {
  const ordered = dated ? [...rows].reverse() : rows;
  const points = ordered.map((row, index) => ({
    axisLabel: axisLabels?.[index],
    label:
      dated && row[0] ? (axis === "Order creation week" ? "Week of " : "") + formatDay(row[0]) : (row[0] ?? "Unknown"),
    values: Object.fromEntries(
      series.map(({ column, hours }) => {
        const cell = row[column];
        if (hours) {
          const value = cell && /^-?\d+(?:\.\d+)?$/.test(cell) ? Number(cell) : null;
          return ["v" + column, { value, display: value === null ? "Unknown" : value + " h" }];
        }
        const value = count(cell);
        return ["v" + column, { value, display: formatCount(value) }];
      }),
    ),
  }));
  return (
    <ChartCard
      title={title}
      description={description}
      kind={bar ? "bar" : "line"}
      horizontal={horizontal}
      showBarValues={horizontal}
      fitLineRange={fitLineRange}
      barColors={barColors}
      categoryHeader={axis}
      tableView={tableView}
      definition={definition}
      showPoints={rows.length < 2}
      series={series.map((s) => ({ key: "v" + s.column, label: s.label, color: `var(--chart-${s.color})` }))}
      {...buildChartData(points)}
    />
  );
}
export function CommerceVisuals({
  ageLinks,
  section,
  rows,
  range,
  today,
  children,
}: {
  section: CommerceModule;
  rows: string[][];
  ageLinks?: React.ReactNode;
  /** The selected period, which dated sections must cover day by day for complete totals. */
  range: DateRange;
  /** The store's calendar date, which says whether the period is still in progress. */
  today: string;
  children: React.ReactNode;
}) {
  const first = rows[0];
  if (!first) return null;
  // A count-only result preserves the source gap when there are no dated closures to chart.
  if ((section === "closed-tickets" && first[1] === "0") || (section === "service-quality" && first[3] === "0")) {
    const gap = closedWithoutCloseTime(first.at(-1));
    if (gap)
      return (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">{modules[section].heading}</h2>
          <EmptyState message={gap} />
        </div>
      );
  }
  switch (section) {
    case "subscriptions": {
      const { missing, gaps, opening, closing, starts, active, passive, other } = balanceChanges(rows, range, today);
      return (
        <>
          <Headlines
            items={[
              [
                "Opening active subscriptions",
                opening,
                opening === null ? "Prior close unavailable" : "Close of " + formatDay(addDays(range.from, -1)),
              ],
              ["Closing active subscriptions", closing, first[0] ? "As of " + formatDay(first[0]) : undefined],
              ["Starts", starts, missing ? "Incomplete period" : "Selected period"],
              ["Active cancellations", active, missing ? "Incomplete period" : "Selected period"],
              ["Passive endings", passive, missing ? "Incomplete period" : "Includes expirations"],
              [
                "Other balance changes",
                other,
                other === null ? "Needs complete balances" : "Includes pauses or returns",
              ],
            ]}
          />
          {missing > 0 && (
            <p className="text-sm font-medium">
              {missingDaysNote(missing)}
              {gaps > 0 && " Opening plus these changes does not add up to the closing balance."}
            </p>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            <Plot
              title="Active subscription trend"
              fitLineRange
              axis="Date"
              rows={rows}
              dated
              series={[{ column: 1, label: "Active subscriptions", color: "1" }]}
            />
            <Plot
              title="Subscription starts and endings"
              axis="Date"
              rows={rows}
              dated
              series={[
                { column: 2, label: "Starts", color: "1" },
                { column: 3, label: "Active cancellations", color: "2" },
                { column: 4, label: "Passive endings", color: "3" },
              ]}
            />
          </div>
        </>
      );
    }
    case "inventory-totals":
      return (
        <div className="space-y-2">
          <Headlines
            items={[
              ["Available units", count(first[0])],
              ["Out-of-stock positions", count(first[1])],
              ["Eligible positions", count(first[2])],
            ]}
          />
          <p className="text-sm text-muted-foreground">
            Each position is one stock record at a source and location. A product can have several positions.
            {first[4] &&
              first[4] !== "Unknown" &&
              first[4] !== first[3] &&
              " Oldest observation: " + formatUtcObservation(first[4]) + "."}
            {first[3] && first[3] !== "Unknown" && " Latest observation: " + formatUtcObservation(first[3]) + "."}
            {count(first[5])
              ? ` ${formatCount(count(first[5]))} of ${formatCount(count(first[2]))} positions predate the 28-day sales window used for cover.`
              : null}
            {count(first[6]) ? ` Positions without an observation date: ${formatCount(count(first[6]))}.` : null}
          </p>
        </div>
      );
    case "inventory-locations":
      return (
        <Plot
          title="Available units by location"
          axis="Location"
          description="Up to ten locations, ranked by available units."
          rows={rows.slice(0, 10)}
          bar
          horizontal
          series={[{ column: 1, label: "Units", color: "1" }]}
        />
      );
    case "ticket-arrivals":
      return (
        <>
          <Plot
            title="Incoming tickets by day"
            description={formatCount(total(rows, 1)) + " tickets created during the selected period, excluding spam."}
            axis="Creation date"
            rows={rows}
            dated
            bar
            series={[{ column: 1, label: "Incoming tickets", color: "1" }]}
          />
        </>
      );
    case "fulfillment-age":
    case "service-age":
      return (
        <>
          <Headlines items={queueHeadlines(section, first)} />
          {ageLinks}
          <Plot
            title={section === "fulfillment-age" ? "Orders awaiting fulfillment by age" : "Open tickets by age"}
            axis="Age"
            description="Full current backlog. Select an age above to inspect the queue."
            horizontal
            bar
            rows={rows}
            series={[{ column: 1, label: section === "service-age" ? "Open tickets" : "Open orders", color: "1" }]}
          />
        </>
      );
    case "subscriber-cohorts":
      return (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Subscriber retention by signup month</h2>
          <p className="text-sm text-muted-foreground">
            Share of the original signup cohort retained. A dash means there is no completed observation.
          </p>
          <CohortMatrix
            caption="Subscriber retention by signup month"
            sizeLabel="Subscribers"
            columns={["Month 1", "Month 2", "Month 3", "Month 6", "Month 12"]}
            rows={rows.map((row) => ({
              id: row[0] ?? "Unknown",
              label: row[0] && /^\d{4}-\d{2}-\d{2}$/.test(row[0]) ? formatMonth(row[0]) : (row[0] ?? "Unknown"),
              size: row[1] ?? "Unknown",
              cells: row.slice(2).map((value) => {
                const percentage = Number(value);
                return value.trim() !== "" && Number.isFinite(percentage)
                  ? {
                      display: value + "%",
                      description: value + "% retained",
                      intensity: percentage / 100,
                      state: "value" as const,
                    }
                  : {
                      display: "—",
                      description: "No completed observation",
                      intensity: null,
                      state: "missing" as const,
                    };
              }),
            }))}
          />
        </div>
      );
    case "fulfillment-history":
    case "support-history": {
      const fulfillment = section === "fulfillment-history";
      return (
        <Plot
          tableView={children}
          title={fulfillment ? "Shopify-reported backlog by day" : "Open support tickets by day"}
          axis="Observed date (UTC)"
          description={
            fulfillment
              ? "Open at each daily UTC observation. Gaps mean no observation was recorded."
              : "Daily totals require an observation from every help desk seen in the selected period. The table shows coverage for each date."
          }
          definition={
            fulfillment
              ? "The same open orders as the current worklist: unfulfilled or partially fulfilled with units left to fulfill, excluding orders Shopify has archived."
              : "The total counts open tickets, excluding spam, across the observed Gorgias and Richpanel help desks."
          }
          dated
          bar
          rows={rows}
          series={[{ column: 1, label: fulfillment ? "Open orders" : "Open tickets", color: "1" }]}
        />
      );
    }
    case "shipping-speed":
      return (
        <Plot
          tableView={children}
          title="Time to fulfill and deliver"
          description="Estimated median hours for each order creation week. The table shows how many shipments had each timestamp."
          definition="Orders still waiting count at their wait so far, so a week with any still waiting shows a lower bound that can still rise."
          dated
          axis="Order creation week"
          rows={rows}
          series={[
            { column: 3, label: "Hours to first shipment", color: "1", hours: true },
            { column: 5, label: "Transit hours, first shipment", color: "2", hours: true },
          ]}
        />
      );
    case "subscriber-movement": {
      const weekly = rows.length > 7;
      const weeks = weekly ? weeklyMovements(rows) : [];
      const partial = weeks.flatMap((week) => (week.partial ? [week.partial] : [])).join(", ");
      const { missing } = missingDays(rows, range, today);
      return (
        <Plot
          title="Subscriber movement"
          tableView={children}
          bar
          axis={weekly ? "First observed day of week" : "Date"}
          axisLabels={weekly ? weeks.map((week) => week.tick) : undefined}
          description={
            (weekly
              ? "Counts are people. Bars start on the first observed day of each week. " +
                (partial ? "Partial weeks: " + partial + ". " : "") +
                "The table shows daily counts."
              : "People starting, returning or ending their last active subscription.") +
            (missing ? " " + missingDaysNote(missing) : "")
          }
          dated={!weekly}
          rows={weekly ? weeks.map((week) => week.row) : rows}
          series={[
            { column: 2, label: "First-time", color: "1" },
            { column: 3, label: "Returning", color: "4" },
            { column: 4, label: "Active churn", color: "2" },
            { column: 5, label: "Passive churn", color: "3" },
          ]}
        />
      );
    }
    case "model-comparison": {
      return (
        <>
          <SectionHeader
            title="Published credit"
            description="All published journeys, including orders outside the valid online cohort."
          />
          <Plot
            tableView={children}
            title="Channel credit by attribution model"
            axis="Channel"
            horizontal
            bar
            description={
              formatCount(total(rows, 1)) +
              " first-touch and " +
              formatCount(total(rows, 2)) +
              " last-touch. Compare models separately from order assignments and ad platform claims. These counts do not measure incremental sales." +
              (hasRemainder(rows) ? " All other channels includes the remaining credit." : "")
            }
            rows={channelNames(topWithRemainder(rows, [1, 2]))}
            series={[
              { column: 1, label: "First touch", color: "1" },
              { column: 2, label: "Last touch", color: "2" },
            ]}
          />
        </>
      );
    }
    case "closed-tickets":
      return (
        <Plot
          title="Tickets closed by day"
          description={[
            formatCount(total(rows, 1)) + " tickets closed during the selected period, excluding spam.",
            closedWithoutCloseTime(first[2]),
          ]
            .filter(Boolean)
            .join(" ")}
          axis="Close date"
          dated
          bar
          rows={rows}
          series={[{ column: 1, label: "Closed tickets", color: "1" }]}
        />
      );
    case "attribution": {
      const eligible = total(rows, 1);
      const assigned = total(
        rows.filter((r) => !attributionStatuses.includes(r[0] ?? "")),
        1,
      );
      return (
        <>
          <SectionHeader title="All valid orders" description="Every sales channel, including repeat purchases." />
          <Headlines
            items={[
              ["Eligible orders", eligible, "Selected period"],
              [
                "One primary label",
                assigned,
                eligible && assigned !== null
                  ? formatShare(Number(assigned) / Number(eligible)) + " of eligible orders"
                  : undefined,
              ],
              [
                "Placeholder labels",
                total(
                  rows.filter((r) => ["(none)", "(other)"].includes(r[0] ?? "")),
                  1,
                ),
                "Included in primary labels",
              ],
              [
                "No signals",
                total(
                  rows.filter((r) => r[0] === "No signals"),
                  1,
                ),
              ],
              [
                "Missing or conflicting primary channel",
                total(
                  rows.filter((row) => row[0] === "No primary channel" || row[0] === "Conflicting primary channels"),
                  1,
                ),
              ],
            ]}
          />
          <Plot
            tableView={children}
            title="Orders by channel or attribution status"
            axis="Channel or attribution status"
            description={
              "Blue bars show assigned labels. Amber bars show why orders lack a single primary channel." +
              (hasRemainder(rows) ? " All other channels adds up the remaining channels." : "")
            }
            barColors={Object.fromEntries(attributionStatuses.map((status) => [status, "var(--chart-5)"]))}
            rows={channelNames(
              topWithRemainder(rows, [1], (row) =>
                [...attributionStatuses, "(none)", "(other)"].includes(row[0] ?? ""),
              ),
            )}
            horizontal
            bar
            series={[{ column: 1, label: "Orders", color: "1" }]}
          />
        </>
      );
    }
    default:
      return children;
  }
}
