import { ComparisonGroups } from "./comparison-groups";
import { DataTable, type DataTableRow } from "@/components/patterns/data-table";
import { SectionHeader } from "@/components/patterns/section-header";
import { Disclosure } from "@/components/ui/disclosure";
import { encodeRef } from "@/features/orders/queries";
import { decimalToNumber, sumDecimals } from "@/lib/data/decimal";
import { formatCount, formatDay, formatLabel, type formatMoneyIn } from "@/lib/format";
import { reportLink, type SearchParams } from "@/lib/filters";
import { GROUPS, GROUP_KEYS, EXAMPLES, type Evidence, type Compared } from "./evidence";

type Props = { params: SearchParams; money: ReturnType<typeof formatMoneyIn> };
export function EvidenceTable({
  params,
  money,
  rows,
  compare = false,
}: Props & { rows: (Evidence | Compared)[]; compare?: boolean }) {
  const hasVisit = !compare && rows.some((row) => "visit" in row && row.visit);
  const data: DataTableRow[] = rows.map((row) => {
    const sample = row.sample;
    const order = row.order_name || "View evidence";
    const href = sample
      ? undefined
      : reportLink("/orders", params, {
          order: encodeRef({ key: row.order_key, processedLocal: row.processed }),
          evidence: "attribution",
        });
    const cells: DataTableRow["cells"] = {
      order: {
        display: order,
        href,
        secondary: (
          <span className="text-xs text-muted-foreground">
            {formatDay(row.processed.slice(0, 10))}
            {"source_system" in row && row.source_system ? " · " + formatLabel(row.source_system) : ""}
          </span>
        ),
        sort: row.processed,
      },
      revenue: { display: money(row.revenue), sort: decimalToNumber(row.revenue) },
      pair: { display: row.pair || "(none)" },
      campaign: { display: row.campaign || "(none)", clamp: true },
    };
    if ("winner" in row) {
      cells.source = { display: formatLabel(row.winner) };
      cells.first = { display: formatLabel(row.first_channel) };
      cells.last = { display: formatLabel(row.last_channel) };
    } else {
      cells.visit = { display: row.visit || "(none)" };
      cells.landing = { display: row.landing || "(none)", clamp: true };
      cells.referrer = { display: row.referrer || "(none)" };
    }
    return { id: row.order_key, cells };
  });
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Up to {EXAMPLES} latest orders.{" "}
        {hasVisit
          ? "Visit example shows one unmatched tag or excluded channel. Order tags can differ."
          : "Source / medium and campaign come from the order."}{" "}
        {rows[0]?.sample
          ? "Illustrative examples. Live orders link to their evidence."
          : "Open an order to check the underlying signals."}
      </p>
      <DataTable
        caption={compare ? "Orders by comparison" : "Orders behind this reason"}
        stackOnMobile
        rows={data}
        columns={[
          { key: "order", header: "Order" },
          ...(compare
            ? [
                { key: "source", header: "Order source" },
                { key: "first", header: "Journey first" },
                { key: "last", header: "Journey last" },
              ]
            : []),
          ...(hasVisit ? [{ key: "visit", header: "Visit example" }] : []),
          { key: "pair", header: compare ? "Source / medium" : "Order source / medium" },
          { key: "campaign", header: "Campaign" },
          ...(!compare
            ? [
                { key: "referrer", header: "Referral domain" },
                { key: "landing", header: "Landing page" },
              ]
            : []),
          { key: "revenue", header: "Net revenue", align: "right" },
        ]}
      />
    </div>
  );
}

export function Comparison({ rows, params, money }: Props & { rows: Compared[] }) {
  const groups = Map.groupBy(rows, (row) => row.bucket);
  const totals = [...groups.values()].flatMap((group) => group.slice(0, 1));
  const orders = totals.reduce((sum, r) => sum + r.orders, 0n);
  const panels = GROUP_KEYS.map((key) => {
    const examples = groups.get(key);
    const total = examples?.[0];
    return {
      key,
      label: GROUPS[key],
      orders: formatCount(total?.orders ?? 0n),
      amount: money(total ? total.amount : 0),
      table: examples ? (
        <EvidenceTable rows={examples} params={params} money={money} compare />
      ) : (
        <p className="text-sm">No orders in this group. Choose another group or adjust your filters.</p>
      ),
    };
  });
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title="Order source vs. journey last touch"
        description={`${formatCount(orders)} orders, ${money(sumDecimals(totals.map((row) => row.amount)))} net revenue. Each order counts in one group.`}
      />
      <ComparisonGroups panels={panels} />
      <Disclosure summary="About these groups" variant="note">
        <p>
          The order source is the channel chosen from the order&apos;s own evidence. The journey last touch is the last
          visit the models can credit. A different channel does not mean incremental revenue.
        </p>
        <p data-metric-definition={GROUPS.different}>
          Both name a channel the models credit, and the two are not the same.
        </p>
        <p data-metric-definition={GROUPS.outside}>
          The order source is a channel no journey in these dates credits with a last touch, such as brand search, email
          or a survey answer, so the two could not have matched.
        </p>
        <p data-metric-definition={GROUPS.uncredited}>
          The journey has no single credited last touch: it is missing, incomplete or conflicting.
        </p>
        <p data-metric-definition={GROUPS.missing}>
          The journey has a last touch, and the order&apos;s own evidence names more than one channel or none, as with a
          direct visit.
        </p>
      </Disclosure>
    </section>
  );
}
