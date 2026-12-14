"use client";
import { lazy, useState, type ComponentType } from "react";
export type MapProps = {
  country: string | null;
  locations: { code: string; label: string; orders: string; href?: string; intensity: number }[];
};
type Location = MapProps["locations"][number];
type Geometry = { viewBox: string; paths: Record<string, string> };
type Names = Record<string, string>;
const ordered = (row: Location | undefined): row is Location => row !== undefined && row.orders !== "0";
/** One hue whose opacity rises with a destination's share of the busiest one drawn; low values recede into the surface. */
const MIN_OPACITY = 0.25;
const NO_ORDERS = "repeating-linear-gradient(-45deg, var(--border) 0 1px, transparent 1px 4px)";
function GeometryView({ geometry, names, locations }: { geometry: Geometry; names: Names } & MapProps) {
  const data = new Map(locations.map((row) => [row.code, row]));
  // Regions under the pointer and under keyboard focus, each outlined on top of its neighbors; the one
  // under the pointer, else the focused one, is named below the map. Focus stays marked when the pointer leaves.
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const active = hovered ?? focused;
  const top = locations.reduce<Location | null>(
    (max, row) => (ordered(row) && (!max || row.intensity > max.intensity) ? row : max),
    null,
  );
  const describe = (code: string) => {
    const row = data.get(code);
    return `${row?.label ?? names[code] ?? code}: ${ordered(row) ? `${row.orders} valid orders` : "no valid orders"}`;
  };
  const outline = (code: string | null, stroke: string, width: number) =>
    code &&
    geometry.paths[code] && (
      <path
        d={geometry.paths[code]}
        fill="none"
        stroke={stroke}
        strokeWidth={width}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
      />
    );
  return (
    <div className="space-y-2">
      <svg
        viewBox={geometry.viewBox}
        className="h-auto max-h-80 w-full"
        role="group"
        aria-label="Shipping destination map. Equivalent links are in the ranked table."
        onPointerLeave={() => setHovered(null)}
      >
        <defs>
          <pattern id="map-no-data" width="6" height="6" patternUnits="userSpaceOnUse">
            <path d="M0 6L6 0" stroke="var(--border)" strokeWidth="0.5" />
          </pattern>
        </defs>
        {Object.entries(geometry.paths).map(([code, d]) => {
          const row = data.get(code);
          const path = (
            <path
              d={d}
              fill={ordered(row) ? "var(--chart-1)" : "url(#map-no-data)"}
              fillOpacity={ordered(row) ? MIN_OPACITY + row.intensity * (1 - MIN_OPACITY) : 1}
              stroke="var(--muted-foreground)"
              strokeWidth="0.45"
            />
          );
          return row?.href ? (
            <a
              key={code}
              href={row.href}
              aria-label={describe(code)}
              className="outline-none"
              onPointerEnter={() => setHovered(code)}
              onFocus={() => setFocused(code)}
              onBlur={() => setFocused(null)}
            >
              <title>{describe(code)}</title>
              {path}
            </a>
          ) : (
            <g key={code} onPointerEnter={() => setHovered(code)}>
              <title>{describe(code)}</title>
              {path}
            </g>
          );
        })}
        {outline(hovered, "var(--foreground)", 1.5)}
        {outline(focused, "var(--ring)", 2.5)}
      </svg>
      <div className="space-y-1 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {top && (
            <span className="flex items-center gap-1.5">
              0
              <span
                aria-hidden
                className="h-2 w-20 rounded-full border"
                style={{
                  background: `linear-gradient(to right, color-mix(in oklab, var(--chart-1) ${MIN_OPACITY * 100}%, transparent), var(--chart-1))`,
                }}
              />
              {top.orders} valid orders
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="size-3 rounded-sm border" style={{ background: NO_ORDERS }} />
            No orders
          </span>
        </div>
        {/* Visual only, on a line of its own so hovering never moves the page: the focused link announces the same. */}
        <p aria-hidden className={active ? "font-medium text-foreground" : undefined}>
          {active ? describe(active) : "Select a destination to drill in."}
        </p>
      </div>
    </div>
  );
}
const World: ComponentType<MapProps> = lazy(async () => {
  const [geometry, names] = await Promise.all([
    import("./assets/countries.json"),
    import("./assets/countries-codes.json"),
  ]);
  return {
    default: (props: MapProps) => <GeometryView geometry={geometry.default} names={names.default} {...props} />,
  };
});
const States: ComponentType<MapProps> = lazy(async () => {
  const [geometry, names] = await Promise.all([
    import("./assets/us-states.json"),
    import("./assets/us-states-codes.json"),
  ]);
  return {
    default: (props: MapProps) => <GeometryView geometry={geometry.default} names={names.default} {...props} />,
  };
});
export default function MapShapes(props: MapProps) {
  return props.country === "US" ? <States {...props} /> : <World {...props} />;
}
