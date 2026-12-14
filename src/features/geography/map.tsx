"use client";
import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MapProps } from "./map-shapes";
const Shapes = lazy(() => import("./map-shapes"));
/** Mobile stays table-first and loads geometry only when requested. Desktop loads it in this feature alone. */
export function GeographyMap(props: MapProps) {
  const desktop = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
  const [chosen, setChosen] = useState<boolean | null>(null);
  const shown = chosen ?? desktop;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Where orders ship</CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={() => setChosen(!shown)}>
            {shown ? "Hide map" : "Show map"}
          </Button>
        </CardAction>
      </CardHeader>
      {shown && (
        <CardContent className="space-y-3">
          <Suspense
            fallback={
              <p
                role="status"
                className={props.country === "US" ? "aspect-[720/455] max-h-80" : "aspect-[720/321] max-h-80"}
              >
                Loading local map…
              </p>
            }
          >
            <Shapes {...props} />
          </Suspense>
          <p className="text-xs text-muted-foreground">
            Equal-area projection, so each destination is drawn at its true relative size
            {props.country === "US" ? ", with Alaska (scaled down) and Hawaii as insets" : ""}. Natural Earth 5.1.1,
            public domain. Simplified de facto boundaries; small or unmapped destinations remain in the table.
          </p>
        </CardContent>
      )}
    </Card>
  );
}
const query = "(min-width: 1024px)";
const subscribe = (callback: () => void) => {
  const media = window.matchMedia(query);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
};
