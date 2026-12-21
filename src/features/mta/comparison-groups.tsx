"use client";

import type { ReactNode } from "react";
import { ReportAnchor } from "@/components/patterns/report-anchor";
import { usePresentationParams } from "@/hooks/use-presentation-params";
import type { Group } from "./evidence";

type Panel = { key: Group; label: string; orders: string; amount: string; table: ReactNode };

/** One bounded, uncached query already supplied all four panels. Switch locally, including on Back. */
export function ComparisonGroups({ panels }: { panels: Panel[] }) {
  const group = usePresentationParams().get("group");
  const selected = panels.find((panel) => panel.key === group) ?? panels[0];
  if (!selected) return null;
  return (
    <div
      id="comparison-groups"
      className="flex scroll-mt-20 flex-col gap-3"
      data-agent-filters={JSON.stringify({ group: selected.key })}
    >
      <nav aria-label="Comparison groups" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {panels.map(({ key, label, orders, amount }) => (
          <ReportAnchor
            key={key}
            href={{ query: { group: key }, fragment: "comparison-groups", presentation: true }}
            aria-current={selected.key === key ? "true" : undefined}
            className="flex flex-col gap-1 rounded-lg border bg-card p-3 aria-current:border-primary aria-current:bg-accent"
          >
            <span className="text-sm font-medium">{label}</span>
            <strong className="text-xl tabular-nums">{orders}</strong>
            <span className="text-sm text-muted-foreground">{amount}</span>
          </ReportAnchor>
        ))}
      </nav>
      <p className="text-sm text-muted-foreground">
        Each order counts once. Orders without a single credited last touch count separately, including incomplete or
        conflicting journeys. Among the rest, missing or ambiguous winners have no clear order source. A different
        channel does not mean incremental revenue.
      </p>
      <h3 className="font-medium">{selected.label}</h3>
      <div key={selected.key}>{selected.table}</div>
    </div>
  );
}
