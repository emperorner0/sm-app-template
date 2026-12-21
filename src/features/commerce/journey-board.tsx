"use client";

import Link from "next/link";
import { usePresentationParams, writePresentationUrl } from "@/hooks/use-presentation-params";
import { DataTable } from "@/components/patterns/data-table";
import { SectionHeader } from "@/components/patterns/section-header";
import { Disclosure } from "@/components/ui/disclosure";
import type { JourneyView } from "./journey-view";
import { withParams, type SearchParams } from "@/lib/filters";
import { modules } from "./modules";

/** Definitions with no place on the page: hidden here, listed in About this data, which reads them from the page. */
const DEFINITIONS = [
  ["First purchase", "The customer's first valid order."],
  ["Repeat recurring", "Subscription renewals."],
  ["Repeat other", "Repeat orders that are not subscription renewals."],
  ["Channel paths", "The top four first or last channels each way. A path can include other touches in between."],
  [
    "Last − first",
    "Last-touch orders minus first-touch orders. A difference between models does not measure incremental sales.",
  ],
  ["Survey evidence", "Orders with a parsed post-purchase survey response. Survey responses never change credit."],
  ["Example order", "An order from the label's most common first channel, where there is one."],
] as const;

/** The `paths` value that narrows the detail table to orders whose first and last channels differ. */
const CHANGED = "changed";

function localLink(href: string) {
  return {
    href,
    onNavigate(event: { preventDefault(): void }) {
      event.preventDefault();
      const url = new URL(href, window.location.origin);
      writePresentationUrl(url);
      document.getElementById(url.hash.slice(1))?.scrollIntoView({ block: "nearest" });
    },
  };
}

export function JourneyBoard({ views, params: applied }: { views: JourneyView[]; params: SearchParams }) {
  const search = usePresentationParams();
  const params = {
    ...applied,
    cohort: search.get("cohort") ?? undefined,
    focus: search.get("focus") ?? undefined,
    primary: search.get("primary") ?? undefined,
    paths: search.get("paths") === CHANGED ? CHANGED : undefined,
  };
  const view = views.find((v) => v.cohort === params.cohort) ?? views[0];
  if (!view) return null;
  const { cohort, roles, labels, changed } = view;
  const changedOnly = params.paths === CHANGED && changed.count > 0;
  const selected = roles.find((r) => r.channel === params.focus) ?? roles[0];
  const focus = selected?.channel;
  const assignment = labels.find((r) => r.id === params.primary);
  const primary = assignment?.id;
  const link = (changes: Record<string, string | null>) =>
    withParams("/attribution", params, changes) + (changes.focus ? "#channel-roles" : "#journeys");
  const assignmentLink = (value: string | null) =>
    withParams("/attribution", params, { primary: value, paths: null }) + "#assignment-detail";
  const changedLink = (on: boolean) =>
    withParams("/attribution", params, { paths: on ? CHANGED : null, primary: null }) + "#assignment-detail";
  const evidence = changedOnly
    ? changed.paths
    : (assignment?.paths ??
      labels.map(({ id, cells }) => ({
        id,
        cells: { ...cells, label: { ...cells.label, ...localLink(assignmentLink(id)) } },
      })));
  return (
    <div
      className="space-y-5"
      data-agent-filters={JSON.stringify({
        cohort,
        focus: focus ?? null,
        primary: primary ?? null,
        paths: changedOnly ? CHANGED : null,
      })}
    >
      <SectionHeader
        title={modules.journeys.heading}
        description="Valid Online DTC orders by purchase date"
        actions={
          <nav
            className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:flex sm:flex-wrap"
            aria-label="Purchase cohort"
          >
            {views.map(({ cohort: k }) => (
              <Link
                key={k}
                prefetch={false}
                aria-current={cohort === k ? "true" : undefined}
                className="rounded-md px-2.5 py-2 text-center text-sm font-medium text-muted-foreground hover:text-foreground aria-current:bg-segment aria-current:text-foreground aria-current:shadow-card aria-current:ring-1 aria-current:ring-border"
                {...localLink(link({ cohort: k, focus: null, primary: null, paths: null }))}
              >
                {k}
              </Link>
            ))}
          </nav>
        }
      />
      {view.empty && (
        <p className="text-sm text-muted-foreground">
          No orders in this cohort. Choose All online to see the full period.
        </p>
      )}
      {view.summary}
      {changed.count > 0 && (
        <p className="text-sm">
          <Link
            prefetch={false}
            className="font-medium text-primary hover:underline"
            {...localLink(changedLink(!changedOnly))}
          >
            {changedOnly
              ? "Show every primary label"
              : `Trace the ${changed.orders} orders whose first and last channels differ`}
          </Link>
        </p>
      )}
      {selected && (
        <>
          <SectionHeader
            title="Who opens and closes?"
            description={<span className="text-foreground">Select a channel to trace its orders.</span>}
          />
          <div id="channel-roles" className="grid scroll-mt-24 items-start gap-4 xl:grid-cols-3">
            <div className="min-w-0 xl:col-span-2">
              <DataTable
                key={cohort}
                caption="Credit by channel, orders with credit under every model"
                stackOnMobile
                pageSize={8}
                preservePageOnDataChange
                columns={[
                  { key: "channel", header: "Channel", sortable: true },
                  ...["First", "Linear", "Last", "Last − first", "Middle only"].map((key) => ({
                    key,
                    header: key,
                    sortable: true,
                    align: "right" as const,
                  })),
                ]}
                rows={roles.map(({ channel, label, cells }) => ({
                  id: channel,
                  cells: {
                    channel: {
                      display: label,
                      ...localLink(link({ focus: channel })),
                      leading:
                        channel === focus ? (
                          <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                        ) : undefined,
                    },
                    ...cells,
                  },
                }))}
              />
            </div>
            <aside
              className="min-w-0 space-y-4 rounded-xl border bg-card p-5 text-sm"
              aria-label="Selected channel paths"
            >
              <h3 className="text-lg font-semibold">{selected.label}</h3>
              <p>
                {selected.unchanged} started and ended here.
                {selected.middleOnly && ` ${selected.middleOnly} involved this channel only in the middle.`}
              </p>
              {selected.flows.map(({ key, total, destinations }) => {
                return (
                  <div key={key}>
                    <h4 className="mb-2 font-medium">
                      {total} {key === "first" ? "arrived from other channels" : "finished elsewhere"}
                    </h4>
                    {destinations.map(({ name, label, orders, width }) => (
                      <div key={name} className="mb-2">
                        <div className="flex justify-between gap-2">
                          <span>{label}</span>
                          <span className="tabular-nums">{orders}</span>
                        </div>
                        {width !== null && (
                          <div className="mt-1 h-1 rounded bg-muted">
                            <div className="h-full rounded bg-primary" style={{ width: width + "%" }} />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </aside>
          </div>
          <Disclosure summary="About these numbers" variant="note">
            Linear divides an order&apos;s credit across its touches, so it can be a fraction.
          </Disclosure>
          <SectionHeader
            title="Time from first channel touch"
            description={view.timed + " completed purchases with measured timing"}
          />
          {view.timing}
        </>
      )}
      <section id="assignment-detail" className="scroll-mt-24 space-y-4">
        <SectionHeader
          title={
            changedOnly
              ? "Paths where the first and last channels differ"
              : assignment
                ? "Paths for " + assignment.cells.label.display
                : "Order evidence and discovery"
          }
          actions={
            changedOnly ? (
              <Link
                className="text-sm font-medium text-primary hover:underline"
                {...localLink(changedLink(false))}
                prefetch={false}
              >
                All primary labels
              </Link>
            ) : primary ? (
              <Link
                className="text-sm font-medium text-primary hover:underline"
                {...localLink(assignmentLink(null))}
                prefetch={false}
              >
                All primary labels
              </Link>
            ) : (
              <Link
                prefetch={false}
                className="text-sm font-medium text-primary hover:underline"
                href={withParams(
                  "/retention",
                  { store: applied.store },
                  { acquisition_dimension: "zero_party_attribution" },
                )}
              >
                Retention by survey source
              </Link>
            )
          }
          description={
            changedOnly ? (
              "Orders with credit under every model whose first channel is not their last, by path. Orders with no channel credit are left out. Each order counts once."
            ) : primary ? (
              "First and last credited channels for this label. Each order counts once."
            ) : (
              <span className="text-foreground">Select a primary label to see first and last touches.</span>
            )
          }
        />
        <DataTable
          stackOnMobile
          mobileSort={false}
          key={JSON.stringify([primary, cohort, changedOnly])}
          caption={
            changedOnly
              ? "Paths whose first and last channels differ"
              : primary
                ? "Endpoint pairs by primary label"
                : "Primary assignment and modeled discovery"
          }
          columns={[
            {
              key: "label",
              header: changedOnly ? "First touch" : primary ? "First touch or status" : "Primary label",
            },
            { key: "orders", header: "Orders", align: "right" },
            ...(primary || changedOnly
              ? []
              : [{ key: "matched", header: "Credit under every model", align: "right" as const }]),
            { key: "opener", header: primary || changedOnly ? "Last touch" : "Most common first touch" },
            { key: "survey", header: "Survey evidence", align: "right" },
            { key: "codes", header: "Discount code", align: "right" },
            { key: "example", header: "Example order" },
          ]}
          rows={evidence}
        />
        <Disclosure summary="About these numbers" variant="note">
          Survey and discount evidence can overlap.
        </Disclosure>
      </section>
      <div hidden>
        {DEFINITIONS.map(([label, text]) => (
          <p key={label} data-metric-definition={label}>
            {text}
          </p>
        ))}
      </div>
    </div>
  );
}
