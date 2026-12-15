import { DataTable } from "@/components/patterns/data-table";
import { ActiveBaseline } from "@/components/patterns/baseline-switch";
import { changeTone, compareValues, slotChanges, type ComparisonPlan } from "@/lib/comparison";
import { calendarDate, formatChangePercent, formatDate, formatMeasure, formatMoney } from "@/lib/format";
import { withDates, type DateParams, type DateRange, type SearchParams } from "@/lib/filters";
import { storeReportPath, switchStoreHref } from "@/lib/store-navigation";
import { slotColumn } from "@/lib/data/period-sql";
import type { StoreComparison } from "./queries";
import { Disclosure } from "@/components/ui/disclosure";
import { StoreAvatar } from "@/components/patterns/store-avatar";

export function StoreComparisonTable({
  data,
  range,
  plan,
  params,
  dates,
  now,
}: {
  data: StoreComparison[];
  range: DateRange;
  plan?: ComparisonPlan;
  params: SearchParams;
  /** Each row's link shows exactly these dates, so the store's report matches the row. */
  dates: DateParams;
  now: Date;
}) {
  const path = storeReportPath();
  const slots = plan?.slots ?? [];
  const mixedCurrencies = new Set(data.map((row) => row.currency)).size > 1;
  const currencyColumn = { key: "currency", header: "Currency" };
  /** The table for one comparison slot; both are rendered and the active one shows. */
  const table = (slot: 0 | 1) => {
    const baseline = plan?.slots[slot];
    const compared = baseline?.range ? baseline : null;
    const notes: { id: string; label: string; issue: string }[] = [];
    const rows = data
      .map(({ store, currency, summary }) => {
        const localToday = store.timeZone ? calendarDate(now, store.timeZone) : null;
        // Each store's day ends in its own time zone, so its changes wait for its own today.
        const coverage = plan
          ? slotChanges({ ...plan, today: localToday ?? plan.today }, summary)[slot]
          : { show: false, issue: null };
        const incomplete = localToday !== null && range.to >= localToday;
        const previous = summary?.[slotColumn(slot, "revenue")];
        const change = compareValues(summary?.revenue ?? null, previous ?? null);
        const issue =
          compared && incomplete
            ? "Today may be incomplete. Changes are hidden until the selected period has ended in this store's local time."
            : coverage.issue;
        if (issue) notes.push({ id: store.id, label: store.label, issue });
        const status = !summary?.latest_date
          ? "No rows in selected period"
          : `${formatDate(summary.latest_date)}${incomplete ? " · Today may be incomplete" : coverage.issue ? " · Changes hidden" : ""}`;
        return {
          id: store.id,
          priority: !summary?.latest_date ? 0 : summary.latest_date < range.to || incomplete || issue ? 1 : 2,
          currency: currency ?? "",
          direction: coverage.show && !issue && change.percent !== null ? change.direction : null,
          movement: coverage.show && !issue && change.percent !== null ? Number(change.percent) : Infinity,
          cells: {
            store: {
              leading: <StoreAvatar label={store.label} logoUrl={store.logoUrl} />,
              display: `${store.label}${data.some((other) => other.store.id !== store.id && other.store.label === store.label) ? ` (${store.id})` : ""}`,
              href: path ? switchStoreHref(path, withDates(params, dates), store.id) : undefined,
            },
            brand: { display: store.brand ?? "—" },
            currency: { display: currency ?? "Unknown" },
            revenue: { display: formatMoney(summary?.revenue ?? null, currency) },
            change: {
              display: issue
                ? "Hidden"
                : !coverage.show
                  ? "—"
                  : change.percent !== null
                    ? formatChangePercent(change.percent)
                    : change.reason === "zero"
                      ? "Zero baseline"
                      : change.reason === "negative"
                        ? "Negative baseline"
                        : "No comparison value",
              sort: coverage.show && !issue && change.percent !== null ? Number(change.percent) : null,
              tone: coverage.show && !issue ? (changeTone(change.direction, "higher") ?? undefined) : undefined,
            },
            orders: { display: formatMeasure(summary?.orders ?? null), sort: summary?.orders ?? null },
            spend: { display: formatMoney(summary?.spend ?? null, currency) },
            status: { display: status },
          },
        };
      })
      .sort((a, b) => a.priority - b.priority || a.currency.localeCompare(b.currency) || a.movement - b.movement);
    const distribution = [
      { direction: "down", label: "Revenue down", color: "bg-destructive" },
      { direction: "flat", label: "Unchanged", color: "bg-muted-foreground" },
      { direction: "up", label: "Revenue up", color: "bg-success" },
      { direction: null, label: "No comparable %", color: "bg-muted-foreground/30" },
    ].map((item) => ({ ...item, count: rows.filter((row) => row.direction === item.direction).length }));
    return (
      <div className="flex flex-col gap-4">
        {compared && rows.length > 1 && (
          <section
            aria-label={"Stores by revenue change vs " + compared.label}
            className="rounded-xl border bg-card p-4 shadow-card"
          >
            <h2 className="font-semibold tracking-tight">
              Revenue across {rows.length} stores{" "}
              <span className="text-sm font-normal text-muted-foreground">vs {compared.short}</span>
            </h2>
            <div className="my-3 flex h-2 overflow-clip rounded-full" aria-hidden>
              {distribution.map((item) => (
                <span key={item.label} className={item.color} style={{ flex: item.count }} />
              ))}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              {distribution.map((item) => (
                <div key={item.label} className="flex flex-wrap items-center gap-x-2">
                  <dt className="flex items-center gap-2">
                    <span aria-hidden className={"size-2.5 rounded-sm " + item.color} />
                    {item.label}
                  </dt>
                  <dd className="font-semibold tabular-nums">{item.count}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <DataTable
          stackOnMobile
          caption="Store performance"
          rows={rows}
          columns={[
            { key: "store", header: "Store" },
            ...(mixedCurrencies ? [currencyColumn] : []),
            { key: "revenue", header: "Net revenue", align: "right", sortable: false },
            ...(compared
              ? [
                  {
                    key: "change",
                    header: `Change vs ${compared.label}`,
                    align: "right" as const,
                    sortable: true,
                  },
                ]
              : []),
            { key: "orders", header: "Orders", align: "right" },
            { key: "spend", header: "Ad spend", align: "right", sortable: false },
            ...(data.some(({ store }) => store.brand) ? [{ key: "brand", header: "Brand" }] : []),
            ...(mixedCurrencies ? [] : [currencyColumn]),
            { key: "status", header: "Latest record", sortable: false },
          ]}
        />
        {!!notes.length && (
          <Disclosure summary="Why some changes are hidden" className="text-sm text-muted-foreground">
            <ul className="flex max-w-prose flex-col gap-2">
              {notes.map((note) => (
                <li key={note.id}>
                  <span className="font-medium">{note.label}:</span> {note.issue}
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-4">
      {slots.length ? <ActiveBaseline a={table(0)} b={table(1)} /> : table(0)}
      <p className="text-xs text-muted-foreground">
        Latest record means rows in the selected dates, not warehouse freshness. Pipeline freshness, period completeness
        and quality checks are not published for any store. Orders can include fractional attribution.{" "}
        {data.some(({ store }) => store.timeZone === null) &&
          "Some stores have no known time zone; their current-day completeness is unknown."}
      </p>
    </div>
  );
}
