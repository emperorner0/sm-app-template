import { encodeRef } from "@/features/orders/queries";
import { formatAttributedConversions, formatCount, formatLabel, formatShare } from "@/lib/format";
import { withParams, type SearchParams } from "@/lib/filters";
import { Headlines, type Headline } from "./visuals";

function decode([
  cohort,
  coverage,
  first,
  last,
  channel,
  assignment,
  orders,
  f,
  m,
  l,
  assists,
  returns,
  same,
  slow,
  timed,
  surveys,
  codes,
  exampleKey,
  exampleTime,
]: string[]) {
  return {
    cohort,
    exampleKey,
    exampleTime,
    coverage: coverage ?? "Unknown",
    first: first ?? "Unknown",
    last: last ?? "Unknown",
    channel: channel ?? "Unknown",
    assignment: assignment ?? "Unknown",
    orders: Number(orders),
    f: Number(f),
    m: Number(m),
    l: Number(l),
    assists: Number(assists),
    returns: Number(returns),
    same: Number(same),
    slow: Number(slow),
    timed: Number(timed),
    surveys: Number(surveys),
    codes: Number(codes),
  };
}
type Row = ReturnType<typeof decode>;
const grouped = (rows: Row[], key: (row: Row) => string) => [...Map.groupBy(rows, key)];
const sum = (
  rows: Row[],
  field:
    "orders" | "f" | "m" | "l" | "assists" | "returns" | "same" | "slow" | "timed" | "surveys" | "codes" = "orders",
) => rows.reduce((n, r) => n + r[field], 0);
const count = (v: number) => ({ display: formatCount(v), sort: v });
const cohorts = ["First purchase", "Repeat other", "Repeat recurring", "Unknown", "All online"];
const share = (v: number, n: number) => formatShare(n ? v / n : null);

// Aggregate and format once on the server. Only the example links for the
// displayed label and path groups leave the server, never all order rows.
export function journeyViews(rows: string[][], params: SearchParams) {
  const data = rows.map(decode);
  return cohorts
    .filter((k) => k !== "Unknown" || data.some((r) => r.cohort === k))
    .map((cohort) =>
      cohortView(
        cohort,
        data.filter((r) => cohort === "All online" || r.cohort === cohort),
        params,
      ),
    );
}
export type JourneyView = ReturnType<typeof cohortView>;

function cohortView(cohort: string, scoped: Row[], params: SearchParams) {
  const paths = scoped.filter((r) => r.coverage === "Comparable");
  const n = sum(scoped),
    credited = sum(paths),
    timed = sum(paths, "timed");
  const destinations = (items: Row[], key: "first" | "last") =>
    grouped(items, (r) => r[key])
      .map(([name, records]) => ({ name, n: sum(records) }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));

  const assigned = scoped.filter((r) => r.orders);
  const countedPaths = paths.filter((r) => r.orders);
  const openings = Map.groupBy(countedPaths, (r) => r.first);
  const endings = Map.groupBy(countedPaths, (r) => r.last);
  const roles = grouped(paths, (r) => r.channel)
    .map(([channel, records]) => {
      const first = sum(records, "f"),
        last = sum(records, "l"),
        linear = sum(records, "m");
      const middle = sum(records, "assists");
      const starts = openings.get(channel) ?? [];
      const ends = endings.get(channel) ?? [];
      const flows = (["first", "last"] as const).map((key) => {
        const items = (key === "first" ? ends : starts).filter((r) => r[key] !== channel);
        const total = sum(items);
        return {
          key,
          total: formatCount(total),
          destinations: destinations(items, key)
            .slice(0, 4)
            .map(({ name, n }) => ({
              name,
              label: formatLabel(name),
              orders: formatCount(n),
              width: n < total ? (100 * n) / total : null,
            })),
        };
      });
      return {
        channel,
        label: formatLabel(channel),
        flows,
        unchanged: formatCount(sum(starts.filter((r) => r.last === channel))),
        cells: {
          First: count(first),
          Linear: { display: formatAttributedConversions(linear), sort: linear },
          Last: count(last),
          "Last − first": { display: (last > first ? "+" : "") + formatCount(last - first), sort: last - first },
          "Middle only": count(middle),
        },
      };
    })
    .sort(
      (a, b) =>
        b.cells.First.sort + b.cells.Last.sort - a.cells.First.sort - a.cells.Last.sort ||
        a.channel.localeCompare(b.channel),
    );

  function evidenceRow(name: string, items: Row[], detailRow: boolean) {
    const comparable = items.filter((r) => r.coverage === "Comparable");
    const top = destinations(comparable, "first")[0];
    const example = items
      .filter((r) => !top || r.first === top.name)
      .sort((a, b) => (b.exampleTime ?? "").localeCompare(a.exampleTime ?? ""))[0];
    const detail =
      example?.exampleKey && example.exampleTime
        ? withParams(
            "/orders",
            { store: params.store, from: params.from, to: params.to, range: params.range },
            {
              evidence: "attribution",
              order: encodeRef({ key: example.exampleKey, processedLocal: example.exampleTime }),
            },
          )
        : undefined;
    return {
      id: name,
      cells: {
        label: detailRow
          ? { display: top ? formatLabel(top.name) : (items[0]?.coverage ?? "Unknown") }
          : { display: formatLabel(name) },
        orders: count(sum(items)),
        matched: count(sum(comparable)),
        opener: detailRow
          ? { display: top ? formatLabel(items[0]?.last ?? "Unknown") : "Unavailable" }
          : { display: top ? formatLabel(top.name) + " · " + formatCount(top.n) : "Unavailable" },
        survey: count(sum(items, "surveys")),
        codes: count(sum(items, "codes")),
        example: { display: detail ? "View evidence" : "Unavailable", href: detail },
      },
    };
  }

  const byOrders = (a: ReturnType<typeof evidenceRow>, b: ReturnType<typeof evidenceRow>) =>
    b.cells.orders.sort - a.cells.orders.sort;
  const labels = grouped(assigned, (r) => r.assignment)
    .map(([name, items]) => ({
      ...evidenceRow(name, items, false),
      paths: grouped(items, (r) => JSON.stringify([r.coverage, r.first, r.last]))
        .map(([id, group]) => evidenceRow(id, group, true))
        .sort(byOrders),
    }))
    .sort(byOrders);
  const summary: Headline[] = [
    ["Valid orders", formatCount(n), "Online DTC"],
    ["Comparable orders", formatCount(credited), n ? share(credited, n) + " of valid orders" : undefined],
    ["Different first and last", formatCount(sum(paths.filter((r) => r.first !== r.last))), "Channel changed"],
    ["Returned to opener", formatCount(sum(paths, "returns")), "Another channel in between"],
    ...grouped(
      scoped.filter((r) => r.coverage !== "Comparable"),
      (r) => r.coverage,
    ).map(([label, items]): [string, string, string] => [
      label,
      formatCount(sum(items)),
      share(sum(items), n) + " of valid orders",
    ]),
  ];
  const same = sum(paths, "same"),
    slow = sum(paths, "slow");
  const period = (label: string, value: number): Headline => [
    label,
    share(value, timed),
    formatCount(value) + " orders",
  ];
  const timing = [period("Same day", same), period("1–7 days", timed - slow - same), period("Over 7 days", slow)];
  return {
    cohort,
    empty: !n,
    summary: <Headlines items={summary} />,
    timing: <Headlines items={timing} />,
    timed: formatCount(timed),
    labels,
    roles,
  };
}
