import "server-only";
import { DataTable } from "@/components/patterns/data-table";
import { changeCell, kpiDelta } from "@/components/patterns/kpi-delta";
import { decimalToNumber, ratio, toUnits, fromUnits } from "@/lib/data/decimal";
import { formatMeasure, formatMoney, formatMoneyIn } from "@/lib/format";
import type { PurchaseMix, PurchaseMeasures } from "./queries";
import { SectionHeader } from "@/components/patterns/section-header";

export function unclassified(totals: PurchaseMeasures | null, mix: PurchaseMix | null): PurchaseMeasures {
  const first = mix?.first,
    repeat = mix?.repeat;
  return {
    netRevenue:
      totals?.netRevenue == null || first?.netRevenue == null || repeat?.netRevenue == null
        ? null
        : fromUnits(toUnits(totals.netRevenue) - toUnits(first.netRevenue) - toUnits(repeat.netRevenue)),
    orders:
      totals?.orders == null || first?.orders == null || repeat?.orders == null
        ? null
        : totals.orders - first.orders - repeat.orders,
  };
}

export function OverviewPurchases({
  totals,
  priorTotals,
  current,
  previous,
  comparedTo,
  currency,
}: {
  totals?: PurchaseMeasures | null;
  priorTotals?: PurchaseMeasures | null;
  current: PurchaseMix | null;
  previous: PurchaseMix | null;
  comparedTo?: string;
  /** The store's reporting currency (ReportContext.currency), or null when unknown. */
  currency: string | null;
}) {
  const money = formatMoneyIn(currency);
  const rows = (["first", "repeat", "unclassified"] as const).map((key) => {
    const measures = key === "unclassified" ? unclassified(totals ?? null, current) : current?.[key];
    const baseline = key === "unclassified" ? unclassified(priorTotals ?? null, previous) : previous?.[key];
    const revenue = measures?.netRevenue ?? null;
    const orders = measures?.orders ?? null;
    return {
      id: key,
      cells: {
        purchase: {
          display:
            key === "first"
              ? "New-customer orders"
              : key === "repeat"
                ? "Repeat-customer orders"
                : "Unclassified balance",
        },
        revenue: { display: formatMoney(revenue, currency) },
        orders: { display: formatMeasure(orders) },
        average: {
          display: formatMoney(key === "unclassified" ? null : ratio(decimalToNumber(revenue), orders), currency),
        },
        change: changeCell(kpiDelta(revenue, baseline?.netRevenue ?? null, money, "higher")),
      },
    };
  });
  return (
    <section aria-labelledby="purchases-heading" className="flex flex-col gap-3">
      <SectionHeader
        id="purchases-heading"
        title="New vs repeat purchases"
        description={`Published new- and repeat-customer order measures for the selected store, dates and sales channel. Counts are orders, not unique people. The balance is the headline total less both groups. Adjustments can affect revenue and counts independently, so the balance has no per-order average.${comparedTo ? ` Revenue change vs ${comparedTo}.` : ""}`}
      />
      <DataTable
        caption="New vs repeat purchases"
        paginate={false}
        columns={[
          { key: "purchase", header: "Purchase type", sortable: false },
          { key: "revenue", header: "Net revenue", align: "right", sortable: false },
          { key: "orders", header: "Orders", align: "right", sortable: false },
          { key: "average", header: "Net revenue / order", align: "right", sortable: false },
          ...(comparedTo
            ? [{ key: "change", header: "Revenue change", align: "right" as const, sortable: false }]
            : []),
        ]}
        rows={rows}
      />
    </section>
  );
}
