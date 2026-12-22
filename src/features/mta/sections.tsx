import { ChartCard, type ChartDatum } from "@/components/charts/chart-card";
import {
  DataTable,
  type DataTableCell,
  type DataTableColumn,
  type DataTableRow,
} from "@/components/patterns/data-table";
import { PlatformMark } from "@/components/patterns/platform-mark";
import { KpiCard, kpiPairs, kpiPhonePairs, kpiStrip } from "@/components/patterns/kpi-card";
import { SectionHeader } from "@/components/patterns/section-header";
import { Disclosure } from "@/components/ui/disclosure";
import { adPlatformLabel } from "@/lib/ad-platforms";
import { decimalToNumber, fromUnits, ratio, sumDecimals, toUnits } from "@/lib/data/decimal";
import {
  EMPTY_VALUE,
  formatAverage,
  formatCount,
  formatLabel,
  formatMeasure,
  formatMultiple,
  formatShare,
  moneyAxis,
} from "@/lib/format";
import { AdThumbnail } from "./ad-thumbnail";
import { MAX_ADS, MTA_DIMENSIONS, MTA_LOOKBACK_DAYS, type Ads, type Credit, type Days, type Depth } from "./rows";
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
/** How many of the dimension's values a journey involved, in words: a bare 1 or 2 in a table says nothing. */
const depthLabel = (dimension: Dimension, values: number) =>
  values >= DEPTH_CAP
    ? `${DEPTH_CAP} or more ${dimension.many}`
    : `${formatCount(values)} ${values === 1 ? dimension.one : dimension.many}`;
const rollupLabel = (count: bigint) => `All other values (${formatCount(count)})`;
/** Marketing channels are warehouse codes, shown as the Order journeys page shows them; other values are names. */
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
/** Values that would still share a label are told apart by the end of their ID, or else by the whole value, tag included. */
const distinctLabel = (label: string) => {
  const id = ID_SUFFIX.exec(label)?.[1];
  const name = nameOf(label);
  if (!id) return label;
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

/** The section's title and controls sit above this, in the page, so they outlast an empty load. */
export function ModelView({
  dimension,
  depth,
  credit,
  money,
  currency,
}: {
  dimension: Dimension;
  depth: Depth[];
  credit: Credit[];
  money: Money;
  currency: string | null;
}) {
  const purchases = depth.reduce((total, row) => total + row.purchases, 0n);
  const revenue = sumDecimals(depth.map((row) => row.revenue));
  const canDiffer = depth.reduce((total, row) => total + row.can_differ, 0n);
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
  const table: DataTableRow[] = credit.map((row) => {
    const change = fromUnits(toUnits(row.last_revenue ?? "0") - toUnits(row.first_revenue ?? "0"));
    return {
      id: row.dimension_value ?? "(all other values)",
      cells: {
        value: valueCell(valueLabel(row), row.dimension_value),
        first_revenue: cell(money(row.first_revenue), amount(row.first_revenue)),
        linear_revenue: cell(money(row.linear_revenue), row.linear_revenue),
        last_revenue: cell(money(row.last_revenue), amount(row.last_revenue)),
        change: cell(money(change), amount(change)),
        first_conversions: cell(formatCount(row.first_conversions), row.first_conversions),
        linear_conversions: cell(formatMeasure(row.linear_conversions), row.linear_conversions),
        last_conversions: cell(formatCount(row.last_conversions), row.last_conversions),
      },
    };
  });
  const depthRows: DataTableRow[] = depth.map((row) => ({
    id: String(row.distinct_values),
    cells: {
      depth: cell(depthLabel(dimension, Number(row.distinct_values)), row.distinct_values),
      purchases: cell(formatCount(row.purchases), row.purchases),
      share: cell(formatShare(ratio(Number(row.purchases), Number(purchases))), row.purchases),
      revenue: cell(money(row.revenue), amount(row.revenue)),
    },
  }));
  const depthHeading = `Purchases by how many ${dimension.many} were involved`;
  return (
    <div className="flex flex-col gap-4">
      <div className={`${kpiStrip} ${kpiPairs}`}>
        <KpiCard
          label="Creditable purchases"
          value={formatCount(purchases)}
          description={`Tracked purchases that can be credited by ${name}, with at least the chosen number of ${dimension.many} involved.`}
        />
        <KpiCard
          label="Creditable revenue"
          value={money(revenue)}
          description="Order revenue of the creditable purchases. Each model divides this same revenue."
        />
        <KpiCard
          label="Models can differ"
          value={formatShare(ratio(Number(canDiffer), Number(purchases)))}
          period={`${formatCount(canDiffer)} of ${formatCount(purchases)} purchases`}
          description={`Purchases with more than one ${dimension.one} involved, or whose last touch credits a different ${dimension.one} than the first. Every model credits the rest to the same ${dimension.one}.`}
        />
      </div>
      <ChartCard
        title={`Revenue credit by ${name}`}
        description={
          credit.length > charted.length
            ? `The ${charted.length} values with the most linear credit. The table lists them all.`
            : "Every value, by linear credit."
        }
        definition="In the table, linear purchases can be fractional because linear credit splits a purchase."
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
              right("change", "First to last change", "Last-touch revenue minus first-touch revenue."),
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
      <h3 className="text-sm font-medium">{depthHeading}</h3>
      <DataTable
        caption={depthHeading}
        columns={[
          { key: "depth", header: `${dimension.short} involved` },
          right("purchases", "Purchases"),
          right("share", "Share"),
          right("revenue", "Revenue"),
        ]}
        rows={depthRows}
        paginate={false}
        stackOnMobile
        mobileSort={false}
      />
      <Disclosure summary="About the models" variant="note">
        <p>First touch gives a purchase to its first eligible touch for this breakdown.</p>
        <p>Last touch gives it to the last eligible touch. Channel eligibility can differ from the order source.</p>
        <p>Linear splits it evenly across eligible touches.</p>
        <p>
          Last touch can also credit an ad, ad group or campaign through visits the other two models never credit, such
          as brand search. Purchases with only those visits are left out of this breakdown.
        </p>
        <p>
          Touches count toward a purchase for up to {MTA_LOOKBACK_DAYS} days before it, SourceMedium&apos;s default.
        </p>
      </Disclosure>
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
        average: cell(formatAverage(average), average),
        revenue: cell(money(row.revenue), amount(row.revenue)),
      },
    };
  });
  const name = dimension.label.toLowerCase();
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={heading} description={`Days from the first ${name} touch to the purchase.`} />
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
        mobileSort={false}
      />
    </div>
  );
}

export function AdsView({
  heading,
  data,
  money,
  assetsHref,
  maturing,
}: {
  heading: string;
  data: Ads;
  money: Money;
  /** One ad's creative assets on Creative performance. */
  assetsHref: (platform: string | null, adId: string) => string;
  /** The dates end within the lookback window, so purchases still to come can credit their touches. */
  maturing: boolean;
}) {
  // Every row carries the totals.
  const total = data.rows[0] ?? data.unmatched;
  const spend = amount(total?.total_spend ?? null);
  const roas = (value: number | null, cost: number | null) => formatMultiple(ratio(value, cost));
  /** A model's revenue credit with its return on the ad's spend beneath, so the three models read alike. */
  const credited = (revenue: number | null, cost: number | null): DataTableCell => ({
    ...cell(money(revenue), revenue),
    secondary: <span className="text-xs text-muted-foreground">{roas(revenue, cost)} ROAS</span>,
  });
  const table: DataTableRow[] = data.rows.map((row) => ({
    id: `${row.platform}|${row.ad_id}`,
    cells: {
      ad: {
        ...cell(row.ad_name ?? "Unnamed ad", row.ad_name ?? row.ad_id),
        href: assetsHref(row.platform, row.ad_id),
        clamp: true,
        leading: row.image_url ? <AdThumbnail src={row.image_url} /> : undefined,
        // The ID tells same-named ads apart in a wide table; a phone card has the platform and amounts for that.
        secondary: (
          <span className="max-sm:hidden">
            <MutedId id={row.ad_id} />
          </span>
        ),
      },
      campaign: { ...cell(row.campaign_name ?? EMPTY_VALUE, row.campaign_name), clamp: true },
      platform: {
        ...cell(row.platform ? adPlatformLabel(row.platform) : "—", row.platform),
        leading: row.platform ? <PlatformMark platform={row.platform} /> : undefined,
      },
      spend: cell(money(row.spend), amount(row.spend)),
      first_revenue: credited(amount(row.first_revenue), amount(row.spend)),
      linear_revenue: credited(row.linear_revenue, amount(row.spend)),
      last_revenue: credited(amount(row.last_revenue), amount(row.spend)),
      platform_revenue: cell(money(row.platform_revenue), row.platform_revenue),
    },
  }));
  // No ROAS: most of the spend behind this credit is on the ads above it.
  const unmatched = data.unmatched && {
    id: "unmatched",
    cells: {
      ad: cell("Not matched to a specific ad", null),
      campaign: cell(EMPTY_VALUE, null),
      platform: cell(EMPTY_VALUE, null),
      spend: cell(money(data.unmatched.spend), null),
      first_revenue: cell(money(data.unmatched.first_revenue), null),
      linear_revenue: cell(money(data.unmatched.linear_revenue), null),
      last_revenue: cell(money(data.unmatched.last_revenue), null),
      platform_revenue: cell(money(data.unmatched.platform_revenue), null),
    },
  };
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={heading}
        description="Online DTC ads outside brand campaigns, by touch date. Order filters and minimum touches do not apply to this section."
      />
      {maturing && (
        <p className="text-sm text-muted-foreground">
          These dates end within the last {MTA_LOOKBACK_DAYS} days, so purchases still to come can credit their touches.
          ROAS here, first touch most of all, may still grow.
        </p>
      )}
      <div className={`${kpiStrip} ${kpiPhonePairs} lg:grid-cols-4`}>
        <KpiCard
          label="Ad spend"
          value={money(total?.total_spend ?? null)}
          description="Online DTC ad spend outside brand campaigns, at every level the platforms report."
        />
        <KpiCard
          label="First-touch ROAS"
          value={roas(amount(total?.total_first_revenue ?? null), spend)}
          description="First-touch revenue credit, dated by the touch, divided by ad spend."
        />
        <KpiCard
          label="Linear ROAS"
          value={roas(total?.total_linear_revenue ?? null, spend)}
          description="Linear revenue credit, dated by the touch, divided by ad spend."
        />
        <KpiCard
          label="Last-touch ROAS"
          value={roas(amount(total?.total_last_revenue ?? null), spend)}
          description="Last-touch revenue credit, dated by the touch, divided by ad spend."
        />
      </div>
      <DataTable
        caption="Ads by spend"
        columns={[
          { key: "ad", header: "Ad" },
          { key: "campaign", header: "Campaign" },
          { key: "platform", header: "Platform", nowrap: true },
          right("spend", "Spend"),
          right("first_revenue", "First touch"),
          right("linear_revenue", "Linear"),
          right("last_revenue", "Last touch"),
          right("platform_revenue", "Platform revenue"),
        ]}
        rows={table}
        totals={unmatched ?? undefined}
        stackOnMobile
        mobilePairs
        truncated={data.truncated}
        defaultSortLabel="Spend, highest first"
      />
      <Disclosure summary="About these numbers" variant="note">
        <p>
          The table lists the {MAX_ADS} ads with the most spend. The totals cover all{" "}
          {formatCount(total?.ad_count ?? 0n)} and what is not matched to a specific ad.
        </p>
        <p data-metric-definition="Not matched to a specific ad">
          Not matched to a specific ad is credit for visits matched only to a campaign or ad group, and spend the
          platform reports above the ad. It has no ROAS of its own, because most of the spend behind its credit is on
          the ads listed. Visits that match no campaign, ad group or ad are not in this section.
        </p>
        <p>
          These totals differ from the credit above. Credit here is dated by the touch, not the purchase, and includes
          subscription renewals and the last-touch purchases that breakdown leaves out.
        </p>
        <p data-metric-definition="Platform revenue">
          Platform revenue is what the ad platform reports with its own attribution window, so it is not comparable one
          to one with the models&apos; credit.
        </p>
      </Disclosure>
    </div>
  );
}
