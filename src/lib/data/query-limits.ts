/** Both warehouse adapters enforce this bound on each result. */
export const MAX_ROWS_LIMIT = 10_000;

export function queryRowLimit(requested = 1000) {
  return Math.min(Math.max(1, requested), MAX_ROWS_LIMIT);
}
