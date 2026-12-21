import { ReportAnchor, type ReportHref } from "@/components/patterns/report-anchor";
import { toChartNumber } from "@/lib/data/decode";
import { ActiveBaseline } from "@/components/patterns/baseline-switch";
import { COMPARISON_DASH, LineSwatch } from "@/components/ui/line-swatch";

type TrendValues = readonly (number | bigint | null)[];
type Grain = "hour" | "day" | "week";
/** How a grain reads in a trend's name, and what its link opens: a weekly trend's table still lists days, while an hourly trend opens today's pacing chart. */
const GRAIN_WORDS: Record<
  Grain,
  { adjective: string; plural: string; period: string; values: string; link: string; destination: string }
> = {
  hour: {
    adjective: "hourly",
    plural: "hours",
    period: "today",
    values: "Hourly",
    link: "hourly pacing",
    destination: "the pacing chart",
  },
  day: {
    adjective: "daily",
    plural: "days",
    period: "the selected period",
    values: "Daily",
    link: "daily values",
    destination: "the table",
  },
  week: {
    adjective: "weekly",
    plural: "weeks",
    period: "the selected period",
    values: "Daily",
    link: "daily values",
    destination: "the table",
  },
};
/** One comparison period's values, aligned to the selected dates with comparisonDates(); null is a gap. */
export type KpiTrendComparison = { label: string; values: TrendValues };
export type KpiTrendData = {
  /** One point per day, per week for a long period (`grain: "week"`), or per hour of today (`grain: "hour"`). */
  values: TrendValues;
  grain?: Grain;
  tableHref: ReportHref;
  /** Each comparison slot's aligned values, in slot order; the one the report's switch picks is drawn dashed behind. */
  comparisons?: readonly (KpiTrendComparison | null)[];
};

const numbers = (raw: TrendValues) => raw.map((value) => (value === null ? null : toChartNumber(value)));
const exact = (raw: TrendValues, values: (number | null)[]) =>
  raw.every((value, index) => value === null || values[index] !== null);

/** SVG path for one series on a shared scale; a missing day breaks the line. */
function linePath(values: (number | null)[], scale: { min: number; max: number; size: number }) {
  const points = values.map((value, index) =>
    value === null
      ? null
      : {
          x: values.length === 1 ? 100 : 2 + (index / (values.length - 1)) * 196,
          y: scale.max === scale.min ? 22 : 42 - ((value / scale.size - scale.min) / (scale.max - scale.min)) * 40,
        },
  );
  return {
    points,
    d: points.map((point, index) => (point ? `${points[index - 1] ? "L" : "M"}${point.x},${point.y}` : "")).join(" "),
  };
}

function Sparkline({
  label,
  grain,
  values,
  comparison,
}: {
  label: string;
  grain: Grain;
  values: (number | null)[];
  comparison: { label: string; values: (number | null)[] } | null;
}) {
  // One scale for both lines, normalized first so large finite values cannot overflow the span.
  const present = [...values, ...(comparison?.values ?? [])].filter((value): value is number => value !== null);
  const size = Math.max(1, ...present.map(Math.abs));
  const scale = { min: Math.min(...present) / size, max: Math.max(...present) / size, size };
  const current = linePath(values, scale);
  const prior = comparison ? linePath(comparison.values, scale) : null;
  const words = GRAIN_WORDS[grain];
  return (
    <svg
      role="img"
      aria-label={`${label}: ${words.adjective} trend for ${words.period}${comparison ? `, with the ${comparison.label} dashed behind it` : ""}. Missing ${words.plural} are gaps.`}
      viewBox="0 0 200 44"
      preserveAspectRatio="none"
      className="h-11 w-full"
    >
      {/* Full color with long dashes reads on both themes; the thinner stroke keeps it behind the period. */}
      {prior && (
        <path
          d={prior.d}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={COMPARISON_DASH}
          vectorEffect="non-scaling-stroke"
          className="text-chart-2"
        />
      )}
      <path
        d={current.d}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        className="text-chart-1"
      />
      {current.points.map((point, index) =>
        point && !current.points[index - 1] && !current.points[index + 1] ? (
          <circle key={index} cx={point.x} cy={point.y} r="2" fill="currentColor" className="text-chart-1" />
        ) : null,
      )}
    </svg>
  );
}

/** Names the dashed line under the sparkline with the swatch the charts' legends use. */
function ComparisonKey({ label }: { label: string }) {
  return (
    <span aria-hidden className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      <LineSwatch color="var(--chart-2)" dashed />
      {/* Capitalized as the main chart's legend is; the label itself reads mid-sentence elsewhere. */}
      <span className="inline-block first-letter:uppercase">{label}</span>
    </span>
  );
}

/**
 * A server-rendered trend linked to its existing detail table, with no extra
 * chart JavaScript. With comparisons, the period the report's switch shows is
 * drawn dashed behind on the same scale, as in the report's main chart.
 */
export function KpiTrend({
  label,
  values: raw,
  tableHref,
  comparisons,
  grain = "day",
}: KpiTrendData & { label: string }) {
  // One point is not a trend; the card's value already says it.
  if (raw.length < 2) return null;
  const values = numbers(raw);
  const prior = (comparisons ?? []).map((comparison) => {
    if (!comparison) return null;
    const aligned = numbers(comparison.values);
    // A comparison that cannot be plotted exactly is left out, never drawn approximately.
    return exact(comparison.values, aligned) && aligned.some((value) => value !== null)
      ? { label: comparison.label, values: aligned }
      : null;
  });
  const plottable = exact(raw, values);
  const present = values.some((value) => value !== null);
  const drawn = plottable && present;
  const words = GRAIN_WORDS[grain];
  const line = (slot: 0 | 1) => (
    <Sparkline label={label} grain={grain} values={values} comparison={prior[slot] ?? null} />
  );
  // The key sits outside the link, whose name is the link's purpose.
  const key = (slot: 0 | 1) => {
    const comparison = prior[slot];
    return comparison ? <ComparisonKey label={comparison.label} /> : null;
  };
  return (
    <div className="col-span-full mt-2 min-w-0">
      <ReportAnchor
        href={tableHref}
        aria-label={`View ${words.link} for ${label}`}
        title={`View ${words.link}`}
        className="block min-w-0 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {drawn ? (
          comparisons ? (
            <ActiveBaseline a={line(0)} b={line(1)} />
          ) : (
            line(0)
          )
        ) : (
          <span className="flex h-11 items-center text-xs text-muted-foreground">
            {plottable
              ? `No ${words.values.toLowerCase()} values`
              : `${words.values} values available in ${words.destination}`}
          </span>
        )}
      </ReportAnchor>
      {drawn && comparisons && <ActiveBaseline a={key(0)} b={key(1)} />}
    </div>
  );
}
