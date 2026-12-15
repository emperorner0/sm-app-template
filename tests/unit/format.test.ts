import { afterEach, describe, expect, it, vi } from "vitest";
import { axisTick, compactNumber, tickTarget, valueTicks } from "@/components/charts/compact-number";
import {
  calendarDate,
  EMPTY_VALUE,
  isCurrency,
  formatCount,
  formatDateRange,
  formatDay,
  formatLabel,
  formatMeasure,
  formatPercent,
  formatPoints,
  formatShare,
  moneyAxis,
  formatWallTime,
  isTimeZone,
} from "@/lib/format";

describe("server formatting", () => {
  afterEach(() => {
    vi.doUnmock("@/app.config");
    vi.resetModules();
  });

  it.each([
    ["en-US", "USD", "$1,234.56"],
    ["de-DE", "EUR", "1.234,56\u00a0€"],
    ["en-US", "JPY", "¥1,235"],
    ["en-US", "KWD", "KWD\u00a01,234.560"],
  ])("uses the configured %s/%s money convention", async (locale, currency, expected) => {
    vi.resetModules();
    vi.doMock("@/app.config", () => ({ appConfig: { locale, currency } }));
    const { formatMoney } = await import("@/lib/format");
    expect(formatMoney("1234.56")).toBe(expected);
    expect(formatMoney("-0.0001")).not.toContain("-");
  });

  it("formats exact counts with every digit", () => {
    expect(formatCount(9_007_199_254_740_993n)).toBe("9,007,199,254,740,993");
    expect(formatCount(null)).toBe("—");
  });

  it("shows fractional measures to two places and whole ones without decimals", () => {
    expect(formatMeasure(1234)).toBe("1,234");
    expect(formatMeasure(12.345)).toBe("12.35");
    expect(formatMeasure("9007199254740993.125")).toBe("9,007,199,254,740,993.13");
  });

  it("formats warehouse dates and wall times without shifting them into a time zone", () => {
    expect(formatDay("2026-10-04")).toBe("Oct 4");
    expect(formatWallTime("2026-10-04T23:30:00")).toBe("Oct 4, 2026, 11:30 PM");
  });

  it("formats ratios as percents", () => {
    expect(formatPercent(0.0126)).toBe("1.26%");
    expect(formatPercent(null)).toBe("—");
    expect(formatPoints(0.005)).toBe("0.50 pts");
    expect(formatPoints(-0.0125)).toBe("-1.25 pts");
    expect(formatPoints(null)).toBe("—");
  });

  it("formats shares to the whole percent, never rounding a positive share to zero", () => {
    expect(formatShare(0.524)).toBe("52%");
    expect(formatShare(0.004)).toBe("under 1%");
    expect(formatShare(0.005)).toBe("1%");
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(-0.004)).toBe("above -1%");
    expect(formatShare(-0.12)).toBe("-12%");
    expect(formatShare(null)).toBe("—");
    expect(formatShare(Number.NaN)).toBe("—");
  });

  it("compacts axis ticks without locale APIs", () => {
    expect([950, 1200, 45_000, 3_400_000, -2500].map(compactNumber)).toEqual(["950", "1.2K", "45K", "3.4M", "-2.5K"]);
  });

  it("labels money axes with the report's currency symbol on its side", () => {
    const usd = moneyAxis("USD");
    expect(usd).toEqual({ prefix: "$", suffix: "" });
    expect([12_000, 950, -2500].map((value) => axisTick(value, usd))).toEqual(["$12K", "$950", "-$2.5K"]);
    expect(moneyAxis(null)).toEqual({ prefix: "", suffix: "" });
    expect(axisTick(0.45, "percent")).toBe("45%");
  });
});

it("formatDateRange writes a range once and a single day without a dash", () => {
  expect(formatDateRange({ from: "2026-09-01", to: "2026-09-28" })).toBe("Sep 1, 2026 – Sep 28, 2026");
  expect(formatDateRange({ from: "2026-09-01", to: "2026-09-01" })).toBe("Sep 1, 2026");
});

it("formatLabel turns warehouse codes into readable labels", () => {
  expect(formatLabel("repeat")).toBe("Repeat");
  expect(formatLabel("online_dtc")).toBe("Online dtc");
  expect(formatLabel(" paid ")).toBe("Paid");
  expect(formatLabel("")).toBe(EMPTY_VALUE);
  expect(formatLabel(null)).toBe(EMPTY_VALUE);
});

describe("store dates", () => {
  it("uses the calendar date in the store's time zone, an IANA name or an order offset", () => {
    const usEvening = new Date("2026-10-10T01:30:00Z");
    expect(calendarDate(usEvening, "America/New_York")).toBe("2026-10-09");
    expect(calendarDate(usEvening, "-07:00")).toBe("2026-10-09");
    expect(calendarDate(new Date("2026-10-09T19:00:00Z"), "+05:30")).toBe("2026-10-10");
    expect(calendarDate(new Date("2026-10-09T12:30:00Z"), "Pacific/Auckland")).toBe("2026-10-10");
  });

  it("recognizes zones calendarDate accepts, and rejects masked or unknown values", () => {
    for (const zone of ["America/Los_Angeles", "UTC", "-07:00"]) expect(isTimeZone(zone)).toBe(true);
    for (const zone of ["2d4bbedff8", "Mars/Olympus", ""]) expect(isTimeZone(zone)).toBe(false);
  });

  it("accepts ISO currency codes Intl can format", () => {
    for (const code of ["USD", "EUR", "JPY"]) expect(isCurrency(code)).toBe(true);
    for (const code of ["nope", "", "US$"]) expect(isCurrency(code)).toBe(false);
  });
});

it("ends a ranking's value axis at the first nice step past its longest bar", () => {
  expect(valueTicks([40081.85, 30000])).toEqual([0, 10000, 20000, 30000, 40000, 50000]);
  expect(valueTicks([50000])).toEqual([0, 10000, 20000, 30000, 40000, 50000]);
  expect(valueTicks([-300, 1200])).toEqual([-500, 0, 500, 1000, 1500]);
  expect(valueTicks([12, 3])).toEqual([0, 5, 10, 15]);
  expect(valueTicks([0.37, 0.1])).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
  expect(valueTicks([])).toEqual([0]);
});

it("aims for fewer value steps on a narrow plot", () => {
  expect(tickTarget(undefined)).toBe(5);
  expect(tickTarget(700)).toBe(5);
  expect(tickTarget(200)).toBe(3);
  expect(tickTarget(100)).toBe(2);
  // A phone's ranking plot: $0, $20K, $40K rather than five crowded labels.
  expect(valueTicks([33_662], tickTarget(200))).toEqual([0, 20_000, 40_000]);
});

it("labels every value tick exactly, so no two read the same", () => {
  const usd = { prefix: "$", suffix: "" };
  const labels = (max: number) => valueTicks([max]).map((tick) => axisTick(tick, usd));
  expect(labels(1100)).toEqual(["$0", "$250", "$500", "$750", "$1K", "$1.25K"]);
  expect(labels(1_200_000)).toEqual(["$0", "$250K", "$500K", "$750K", "$1M", "$1.25M"]);
  expect(labels(0.08)).toEqual(["$0", "$0.02", "$0.04", "$0.06", "$0.08"]);
  expect(valueTicks([0.37]).map((tick) => axisTick(tick, "percent"))).toEqual(["0%", "10%", "20%", "30%", "40%"]);
});
