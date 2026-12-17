import { ChartCard, type ChartDatum } from "@/components/charts/chart-card";
import {
  DataTable,
  type DataTableCell,
  type DataTableColumn,
  type DataTableRow,
} from "@/components/patterns/data-table";
import { PlatformMark } from "@/components/patterns/platform-mark";
import { KpiCard, kpiStrip } from "@/components/patterns/kpi-card";
import { SectionHeader } from "@/components/patterns/section-header";
import { Disclosure } from "@/components/ui/disclosure";
import { adPlatformLabel } from "@/lib/ad-platforms";
import { decimalToNumber, ratio, shareOfPositiveTotal, sumDecimals } from "@/lib/data/decimal";
import { formatCount, formatLabel, formatMeasure, formatMultiple, formatShare, moneyAxis } from "@/lib/format";
import { AdThumbnail } from "./ad-thumbnail";
import { MAX_ADS, MTA_DIMENSIONS, type Ad, type Credit, type Days, type Depth, type Health } from "./rows";
import { DEPTH_CAP } from "./rows";

type Money = (value: string | number | null) => string;
/** The chart shows this many values; the table lists them all. */
const CHART_VALUES = 10;
/** A chart axis label longer than this is cut short; the full value is on hover and in the table. */
const AXIS_LABEL_CHARS = 28;
/** A long axis label keeps this many characters from its start and its end. */
const AXIS_HEAD_CHARS = 16;
const AXIS_TAIL_CHARS = 11;
/** Two values that would share a label also show this many final digits of their ID. */
const AXIS_ID_CHARS = 6;

type Dimension = (typeof MTA_DIMENSIONS)[number];

const right = (key: string, header: string, definition?: string): DataTableColumn => ({
  key,
  header,
  align: "right",
  definition,
});
const cell = (display: string, sort: string | number | bigint | null) => ({ display, sort });
const amount = (value: string | null) => decimalToNumber(value);
const rollupLabel = (count: bigint) => `All other values (${formatCount(count)})`;
/** Marketing channels are warehouse codes, shown as the Attribution page shows them; other values are names. */
const valueText = (dimension: Dimension, value: string) =>
  dimension.value === "marketing_channel" ? formatLabel(value) : value;
const TAG_PREFIX = /^\[[^\]]*\]\s*/;
/** A platform ID is a long run of digits; a short number in parentheses, such as a year, stays part of the name. */
const ID_SUFFIX = /\s*\((\d{6,})\)$/;
/** A label without the leading [platform] tag and trailing numeric (id) some published values carry. */
const nameOf = (label: string) => label.replace(TAG_PREFIX, "").replace(ID_SUFFIX, "") || label;
/** A long name keeps its start and end, where names of one family differ. */
const shortLabel = (name: string) =>
  name.length <= AXIS_LABEL_CHARS
    ? name
    : `${name.slice(0, AXIS_HEAD_CHARS).trimEnd()}…${name.slice(-AXIS_TAIL_CHARS).trimStart()}`;
/** Values that would still share a label are told apart by the end of their ID, or else by the whole name. */
const distinctLabel = (label: string) => {
  const id = ID_SUFFIX.exec(label)?.[1];
  const name = nameOf(label);
  if (!id) return name;
  const head = name.slice(0, AXIS_LABEL_CHARS - AXIS_ID_CHARS - 3).trimEnd();
  return `${head}${head.length < name.length ? "…" : ""} #${id.slice(-AXIS_ID_CHARS)}`;
};
const MutedId = ({ id }: { id: string }) => <span className="text-xs text-muted-foreground tabular-nums">{id}</span>;
/**
 * A table value, clamped to two lines. A published value's trailing numeric (id), which the clamp would hide,
 * sits muted beneath; `value` is null for the rollup row, whose label is not a published value.
 */
const valueCell = (label: string, value: string | null): DataTableCell => {
  const id = value === null ? undefined : ID_SUFFIX.exec(value)?.[1];
  if (!id) return { ...cell(label, value), clamp: true };
  return { ...cell(label.replace(ID_SUFFIX, "") || label, value), clamp: true, secondary: <MutedId id={id} /> };
};
const axisLabels = (labels: string[]) => {
  const short = labels.map((label) => shortLabel(nameOf(label)));
  return short.map((label, index) =>
    short.indexOf(label) === short.lastIndexOf(label) ? label : distinctLabel(labels[index] ?? label),
  );
};

export function HealthView({ heading, rows, money }: { heading: string; rows: Health[]; money: Money }) {
  const purchases = rows.reduce((total, row) => total + row.purchases, 0n);
  const revenue = sumDecimals(rows.map((row) => row.revenue));
  const table: DataTableRow[] = MTA_DIMENSIONS.map(({ value, label }) => {
    const count = rows.reduce((total, row) => total + row[`${value}_purchases`], 0n);
    const dimensionRevenue = sumDecimals(rows.map((row) => row[`${value}_revenue`]));
    return {
      id: value,
      cells: {
        dimension: cell(label, label),
        purchases: cell(formatCount(count), count),
        purchase_share: cell(formatShare(ratio(Number(count), Number(purchases))), Number(count)),
        revenue: cell(money(dimensionRevenue), amount(dimensionRevenue)),
        revenue_share: cell(formatShare(shareOfPositiveTotal(dimensionRevenue, revenue)), amount(dimensionRevenue)),
      },
    };
  });
  const sources: DataTableRow[] = rows.map((row) => ({
    id: row.source_system ?? "(none)",
    cells: {
      source: cell(formatLabel(row.source_system), row.source_system),
      purchases: cell(formatCount(row.purchases), row.purchases),
      purchase_share: cell(formatShare(ratio(Number(row.purchases), Number(purchases))), row.purchases),
      revenue: cell(money(row.revenue), amount(row.revenue)),
    },
  }));
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={heading}
        description="How many tracked purchases each dimension can credit. A dimension can credit a purchase when its journey has a valid touch of that dimension."
      />
      <div className={`${kpiStrip} sm:grid-cols-2`}>
        <KpiCard
          label="Tracked purchases"
          value={formatCount(purchases)}
          description="Purchases the event tracking recorded in these dates, by purchase date. This is not the order count."
        />
        <KpiCard
          label="Tracked purchase revenue"
          value={money(revenue)}
          description="Order revenue of the tracked purchases, as the journeys table carries it."
        />
      </div>
      <DataTable
        caption="Attributable purchases by dimension"
        columns={[
          { key: "dimension", header: "Dimension" },
          right("purchases", "Attributable purchases"),
          right("purchase_share", "Share of tracked purchases"),
          right("revenue", "Attributable revenue"),
          right("revenue_share", "Share of tracked revenue"),
        ]}
        rows={table}
        paginate={false}
        stackOnMobile
      />
      {sources.length > 1 && (
        <DataTable
          caption="Tracked purchases by tracking source"
          columns={[
            { key: "source", header: "Tracking source" },
            right("purchases", "Tracked purchases"),
            right("purchase_share", "Share"),
            right("revenue", "Revenue"),
          ]}
          rows={sources}
          paginate={false}
          stackOnMobile
        />
      )}
    </div>
  );
}

export function ModelView({
  heading,
  dimension,
  depth,
  credit,
  money,
  currency,
}: {
  heading: string;
  dimension: Dimension;
  depth: Depth[];
  credit: Credit[];
  money: Money;
  currency: string | null;
}) {
  const purchases = depth.reduce((total, row) => total + row.purchases, 0n);
  const revenue = sumDecimals(depth.map((row) => row.revenue));
  const name = dimension.label.toLowerCase();
  const valueLabel = (row: Credit) =>
    row.dimension_value === null ? rollupLabel(row.value_count) : valueText(dimension, row.dimension_value);
  const charted = credit.filter((row) => row.dimension_value !== null).slice(0, CHART_VALUES);
  const shortLabels = axisLabels(charted.map(valueLabel));
  const chart: ChartDatum[] = charted.map((row, index) => ({
    label: valueLabel(row),
    axisLabel: shortLabels[index] ?? valueLabel(row),
    first: amount(row.first_revenue),
    linear: row.linear_revenue,
    last: amount(row.last_revenue),
  }));
  const table: DataTableRow[] = credit.map((row) => ({
    id: row.dimension_value ?? "(all other values)",
    cells: {
      value: valueCell(valueLabel(row), row.dimension_value),
      first_revenue: cell(money(row.first_revenue), amount(row.first_revenue)),
      linear_revenue: cell(money(row.linear_revenue), row.linear_revenue),
      last_revenue: cell(money(row.last_revenue), amount(row.last_revenue)),
      first_conversions: cell(formatCount(row.first_conversions), row.first_conversions),
      linear_conversions: cell(formatMeasure(row.linear_conversions), row.linear_conversions),
      last_conversions: cell(formatCount(row.last_conversions), row.last_conversions),
    },
  }));
  const depthRows: DataTableRow[] = depth.map((row) => ({
    id: String(row.distinct_values),
    cells: {
      depth: cell(
        Number(row.distinct_values) >= DEPTH_CAP ? `${DEPTH_CAP} or more` : formatCount(row.distinct_values),
        row.distinct_values,
      ),
      purchases: cell(formatCount(row.purchases), row.purchases),
      share: cell(formatShare(ratio(Number(row.purchases), Number(purchases))), row.purchases),
      revenue: cell(money(row.revenue), amount(row.revenue)),
    },
  }));
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={`${heading}: ${name}`}
        description={`Each model's credit for purchases that ${name} can attribute. First touch gives a purchase to its first valid touch, last touch to its last, and linear splits it evenly across its touches.`}
      />
      <div className={`${kpiStrip} sm:grid-cols-2`}>
        <KpiCard
          label="Modeled purchases"
          value={formatCount(purchases)}
          description="Tracked purchases the selected dimension can attribute, with at least the minimum number of distinct values."
        />
        <KpiCard
          label="Attributable revenue"
          value={money(revenue)}
          description="Order revenue of the modeled purchases. Each model divides this same revenue."
        />
      </div>
      <ChartCard
        title={`Revenue credit by ${name}`}
        description={`The ${CHART_VALUES} values with the most linear credit.`}
        definition="Last-touch credit counts only purchases in this population, so it can be lower than the ad report's last-touch total. In the table, linear purchases can be fractional because linear credit splits a purchase."
        kind="bar"
        horizontal
        series={[
          { key: "first", label: "First touch", color: "var(--chart-1)" },
          { key: "linear", label: "Linear", color: "var(--chart-2)" },
          { key: "last", label: "Last touch", color: "var(--chart-3)" },
        ]}
        data={chart}
        categoryHeader={dimension.label}
        valueFormat={moneyAxis(currency)}
        tableView={
          <DataTable
            caption={`Credit by ${name}`}
            columns={[
              { key: "value", header: dimension.label },
              right("first_revenue", "First-touch revenue"),
              right("linear_revenue", "Linear revenue"),
              right("last_revenue", "Last-touch revenue"),
              right("first_conversions", "First-touch purchases"),
              right("linear_conversions", "Linear purchases"),
              right("last_conversions", "Last-touch purchases"),
            ]}
            rows={table}
            stackOnMobile
            defaultSortLabel="Linear revenue, highest first"
          />
        }
      />
      <DataTable
        caption="Modeled purchases by distinct values in the journey"
        columns={[
          { key: "depth", header: "Distinct values" },
          right("purchases", "Purchases"),
          right("share", "Share"),
          right("revenue", "Revenue"),
        ]}
        rows={depthRows}
        paginate={false}
        stackOnMobile
      />
    </div>
  );
}

export function DaysView({
  heading,
  dimension,
  rows,
  money,
}: {
  heading: string;
  dimension: Dimension;
  rows: Days[];
  money: Money;
}) {
  const table: DataTableRow[] = rows.map((row) => {
    const average = ratio(Number(row.total_days), Number(row.purchases));
    return {
      id: row.first_value ?? "(all other values)",
      cells: {
        value: valueCell(
          row.first_value === null ? rollupLabel(row.value_count) : valueText(dimension, row.first_value),
          row.first_value,
        ),
        purchases: cell(formatCount(row.purchases), row.purchases),
        average: cell(formatMeasure(average), average),
        revenue: cell(money(row.revenue), amount(row.revenue)),
      },
    };
  });
  const name = dimension.label.toLowerCase();
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={heading}
        description={`How long modeled purchases took from their first valid ${name} touch, by that first-touch value.`}
      />
      <DataTable
        caption={`Days to conversion by first-touch ${name}`}
        columns={[
          { key: "value", header: `First-touch ${name}` },
          right("purchases", "Purchases"),
          right("average", "Average days"),
          right("revenue", "Revenue"),
        ]}
        rows={table}
        stackOnMobile
      />
      <Disclosure summary="About these numbers" variant="note">
        <p data-metric-definition="Average days">
          Average days counts the days from a purchase's first valid touch to the purchase, averaged over purchases.
        </p>
      </Disclosure>
    </div>
  );
}

export function AdsView({
  heading,
  data,
  money,
}: {
  heading: string;
  data: { rows: Ad[]; truncated: boolean };
  money: Money;
}) {
  const [first] = data.rows;
  const spend = amount(first?.total_spend ?? null);
  const roas = (value: number | null, cost: number | null) => formatMultiple(ratio(value, cost));
  const table: DataTableRow[] = data.rows.map((row) => ({
    id: `${row.platform}|${row.ad_id}`,
    cells: {
      ad: {
        ...cell(row.ad_name ?? "Unnamed ad", row.ad_name ?? row.ad_id),
        clamp: true,
        leading: row.image_url ? <AdThumbnail src={row.image_url} /> : undefined,
        secondary: <MutedId id={row.ad_id} />,
      },
      platform: {
        ...cell(row.platform ? adPlatformLabel(row.platform) : "—", row.platform),
        leading: row.platform ? <PlatformMark platform={row.platform} /> : undefined,
      },
      spend: cell(money(row.spend), amount(row.spend)),
      first_revenue: cell(money(row.first_revenue), amount(row.first_revenue)),
      linear_revenue: cell(money(row.linear_revenue), row.linear_revenue),
      last_revenue: cell(money(row.last_revenue), amount(row.last_revenue)),
      linear_roas: cell(roas(row.linear_revenue, amount(row.spend)), ratio(row.linear_revenue, amount(row.spend))),
      platform_revenue: cell(money(row.platform_revenue), row.platform_revenue),
    },
  }));
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={heading}
        description={`Each model's revenue credit for non-brand ads, by the date of the credited touch, beside spend and what the platform reports. The list keeps the ${MAX_ADS} ads with the most spend; the totals cover all ${formatCount(first?.ad_count ?? 0n)}.`}
      />
      <div className={`${kpiStrip} sm:grid-cols-2 lg:grid-cols-4`}>
        <KpiCard
          label="Ad spend"
          value={money(first?.total_spend ?? null)}
          description="Spend on ad-level, non-brand rows."
        />
        <KpiCard
          label="First-touch ROAS"
          value={roas(amount(first?.total_first_revenue ?? null), spend)}
          description="First-touch revenue credit divided by ad spend."
        />
        <KpiCard
          label="Linear ROAS"
          value={roas(first?.total_linear_revenue ?? null, spend)}
          description="Linear revenue credit divided by ad spend."
        />
        <KpiCard
          label="Last-touch ROAS"
          value={roas(amount(first?.total_last_revenue ?? null), spend)}
          description="Last-touch revenue credit divided by ad spend."
        />
      </div>
      <DataTable
        caption="Ads by spend"
        columns={[
          { key: "ad", header: "Ad" },
          { key: "platform", header: "Platform", nowrap: true },
          right("spend", "Spend"),
          right("first_revenue", "First touch"),
          right("linear_revenue", "Linear"),
          right("last_revenue", "Last touch"),
          right("linear_roas", "Linear ROAS"),
          right("platform_revenue", "Platform revenue"),
        ]}
        rows={table}
        stackOnMobile
        truncated={data.truncated}
        defaultSortLabel="Spend, highest first"
      />
      <Disclosure summary="About these numbers" variant="note">
        <p data-metric-definition="Platform revenue">
          Platform revenue is what the ad platform reports with its own attribution window, so it is not comparable one
          to one with the models&apos; credit.
        </p>
      </Disclosure>
    </div>
  );
}
