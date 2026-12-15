/**
 * Exact arithmetic for BigQuery NUMERIC values (money), which arrive as
 * decimal text with up to nine fractional digits. Adding them as JavaScript
 * numbers would drift; these helpers add them as integers of 1e-9 units.
 * Ratios (AOV, CPC, ROAS) are approximate by nature and use decimalToNumber.
 */

const SCALE = 9;
const FACTOR = 10n ** BigInt(SCALE);
const DECIMAL = /^(-?)(\d+)(?:\.(\d{1,9}))?$/;

export function toUnits(value: string): bigint {
  const match = DECIMAL.exec(value);
  if (!match) throw new Error(`"${value}" is not a NUMERIC value.`);
  const [, sign, whole = "0", fraction = ""] = match;
  const units = BigInt(whole) * FACTOR + BigInt(fraction.padEnd(SCALE, "0"));
  return sign === "-" ? -units : units;
}

export function fromUnits(units: bigint): string {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const whole = absolute / FACTOR;
  const fraction = (absolute % FACTOR).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** Exact sum; null only when every input is null. */
export function sumDecimals(values: readonly (string | null)[]): string | null {
  let total: bigint | null = null;
  for (const value of values) if (value !== null) total = (total ?? 0n) + toUnits(value);
  return total === null ? null : fromUnits(total);
}

/** Exact minimum, for nonnegativeShare(); null only when every input is null. */
export function minDecimal(values: readonly (string | null)[]): string | null {
  let low: bigint | null = null;
  for (const value of values) if (value !== null && (low === null || toUnits(value) < low)) low = toUnits(value);
  return low === null ? null : fromUnits(low);
}

/** An approximate number for ratios and charts. */
export function decimalToNumber(value: string | null): number | null {
  if (value === null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** numerator / denominator, or null when either is missing or the denominator is zero. */
export function ratio(numerator: number | null, denominator: number | null): number | null {
  return numerator === null || denominator === null || denominator === 0 ? null : numerator / denominator;
}

/**
 * A member's share of a positive total, or null when the total is zero, negative or missing. A negative
 * member, such as a product whose returns exceed its sales, has a negative share, and the shares still sum
 * to one. The caller supplies full-query totals.
 */
export function shareOfPositiveTotal(value: string | null, total: string | null): number | null {
  if (total === null || toUnits(total) <= 0n) return null;
  return ratio(decimalToNumber(value), decimalToNumber(total));
}

/** A share is meaningful only for a positive total with no negative members. The caller supplies full-query totals. */
export function nonnegativeShare(value: string | null, total: string | null, minimum: string | null): number | null {
  if (total === null || minimum === null || toUnits(total) <= 0n || toUnits(minimum) < 0n) return null;
  return ratio(decimalToNumber(value), decimalToNumber(total));
}
