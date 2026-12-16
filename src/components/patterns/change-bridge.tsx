import { cn } from "@/lib/utils";

/** Positions are cumulative changes from the opening balance. Only pixel positions use floats. */
export function bridgeSteps(values: readonly bigint[]) {
  const stops = [0n];
  let total = 0n;
  for (const value of values) {
    total += value;
    stops.push(total);
  }
  const low = stops.reduce((a, b) => (a < b ? a : b));
  const high = stops.reduce((a, b) => (a > b ? a : b));
  const position = (n: bigint) => (low === high ? 50 : Number(((n - low) * 10000n) / (high - low)) / 100);
  return {
    total,
    zero: position(0n),
    steps: [...values, total].map((value, i) => {
      const start = i === values.length ? 0n : (stops[i] ?? 0n);
      const a = position(start),
        b = position(start + value);
      return { left: Math.min(a, b), width: Math.abs(b - a), end: b, value };
    }),
  };
}

export function ChangeBridge({
  items,
  format,
  totalLabel,
}: {
  items: { label: string; value: bigint }[];
  format: (value: bigint) => string;
  totalLabel: string;
}) {
  const { zero, steps } = bridgeSteps(items.map((item) => item.value));
  // One grid for every row, so the value column fits the longest number and the bars still line up.
  return (
    <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm tabular-nums sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto]">
      {steps.map(({ left, width, end, value }, i) => {
        const last = i === items.length;
        const label = items[i]?.label ?? totalLabel;
        return (
          <div
            key={label}
            className={cn(
              "col-span-full grid grid-cols-subgrid items-center gap-y-1 py-2",
              last && "mt-1 border-t pt-3 font-semibold",
            )}
          >
            <dt className="wrap-anywhere">{label}</dt>
            <dd className="contents">
              <span
                aria-hidden
                className="relative col-span-full row-start-2 h-2 rounded-sm bg-muted sm:col-span-1 sm:row-start-auto sm:h-3"
              >
                <span
                  className="absolute -inset-y-1 border-l border-muted-foreground/65"
                  style={{ left: zero + "%" }}
                />
                <span
                  className={cn(
                    "absolute inset-y-0 rounded-xs",
                    last ? "bg-primary" : value < 0n ? "bg-destructive" : "bg-success",
                  )}
                  style={{ left: left + "%", width: width + "%" }}
                />
                {!last && i + 1 < items.length && (
                  <span
                    className="absolute top-full h-6 border-l border-dashed border-muted-foreground/50 max-sm:hidden"
                    style={{ left: end + "%" }}
                  />
                )}
              </span>
              <span
                className={cn(
                  "text-right font-medium whitespace-nowrap",
                  last ? "font-semibold" : value > 0n ? "text-success" : value < 0n && "text-destructive",
                )}
              >
                {value > 0n ? "+" : ""}
                {format(value)}
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
