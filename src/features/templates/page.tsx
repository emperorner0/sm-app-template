import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { appConfig } from "@/app.config";
import { ReportPage } from "@/components/shell/report-page";
import { LoadingState } from "@/components/patterns/data-states";
import { ConnectDataLink } from "@/components/patterns/connect-data-link";
import { SectionHeader } from "@/components/patterns/section-header";
import { Card, CardContent, cardGridStyles } from "@/components/ui/card";
import { requireViewer } from "@/lib/auth/require-viewer";
import { loadStores } from "@/lib/data/stores.server";
import type { SearchParams } from "@/lib/filters";
import {
  PRESET_GROUPS,
  PRESET_RELATIONS,
  PRESETS,
  offeredPresets,
  presetHref,
  presetReadiness,
  type Readiness,
} from "./presets";
import { storeSourcesHref } from "@/lib/workspace-links.server";
import { loadModuleAvailability } from "@/lib/data/module-readiness.server";
import { getPresetSources } from "./queries";

export const metadata: Metadata = { title: "Templates" };

const READINESS_LABEL: Record<Readiness["state"], string> = {
  ready: "Required data available",
  limited: "Limited",
  unavailable: "Unavailable",
  unknown: "Availability unknown",
};

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  return (
    <ReportPage
      title="Templates"
      description="Starting points for common questions. Each opens a report already set up to answer it."
      pathname="/templates"
      params={params}
      dates={false}
      sources={PRESET_RELATIONS.map((relation) => ({
        relation,
        scope:
          "Template availability for the selected store. The selected reporting period can still have no activity.",
      }))}
    >
      {({ filters }) => (
        <Suspense
          key={filters.storeId}
          fallback={<LoadingState variant="grid" label="Checking which templates are ready" />}
        >
          <PresetList storeId={filters.storeId} />
        </Suspense>
      )}
    </ReportPage>
  );
}

async function PresetList({ storeId }: { storeId: string }) {
  const access = await requireViewer({ storeId });
  const stores = loadStores();
  const [availability, metadata, storeCount, storeName] = await Promise.all([
    loadModuleAvailability(storeId),
    getPresetSources(storeId),
    // A fixed-store deployment has one store; otherwise the request's cached list, or unknown.
    access.storeId !== null
      ? 1
      : stores.then(
          (list) => list.length,
          () => null,
        ),
    stores.then(
      (list) => list.find((store) => store.id === storeId)?.label ?? storeId,
      () => storeId,
    ),
  ]);
  const sourcesHref = storeSourcesHref(storeId, access);
  const presets = offeredPresets(PRESETS, { routes: appConfig.nav.map((item) => item.href), storeCount });
  const reports = appConfig.nav.filter(
    (item) =>
      (item.requirement || item.sections) &&
      (item.scope !== "all-stores" || (storeCount !== 1 && access.storeId === null)),
  );
  const operations = new Map(
    presets.filter((preset) => preset.group === "Operations").map((preset) => [preset.route, preset]),
  );
  const questions = presets
    .filter((preset) => !operations.has(preset.route))
    .map((preset) => {
      const key = preset.params.view ? preset.route + "#" + preset.params.view : preset.route;
      const missing = availability.missing[key] ?? availability.missing[preset.route];
      const readiness: Readiness = missing
        ? { state: "unavailable", reason: missing }
        : availability.unknown.includes(key)
          ? { state: "unknown", reason: "Source coverage is unconfirmed." }
          : presetReadiness(preset, metadata);
      return { preset, readiness };
    });
  /** A report card's question opens its section when the template names one. */
  const reportTarget = (href: `/${string}`) => {
    const hash = operations.get(href)?.hash;
    return hash ? href + "#" + hash : href;
  };
  // One store connection fills every card that needs data, so the action appears once, above them.
  const needsData =
    reports.filter((item) => availability.missing[item.href] ?? availability.missing[reportTarget(item.href)]).length +
    questions.filter(({ readiness }) => readiness.state === "unavailable").length;
  return (
    <div className="flex flex-col gap-8">
      {needsData > 0 && sourcesHref && (
        <section
          aria-label="Store data sources"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 sm:p-5"
        >
          <div className="min-w-0">
            <p className="font-medium">
              {needsData === 1 ? "One template needs" : needsData + " templates need"} data {storeName} has not
              published yet
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {access.mode === "sample"
                ? "Choose your store in the SourceMedium workspace to connect a source."
                : `Connect a source, or check which sources supply data for ${storeName}.`}
            </p>
          </div>
          <ConnectDataLink href={sourcesHref} />
        </section>
      )}
      {["Operations templates", "Needs data", "Reports"].map((group) => {
        const items = reports.filter(
          (item) =>
            group ===
            (availability.missing[item.href]
              ? "Needs data"
              : operations.has(item.href)
                ? "Operations templates"
                : "Reports"),
        );
        if (!items.length) return null;
        return (
          <section key={group} aria-label={group} className="flex flex-col gap-3">
            <SectionHeader title={group} />
            <ul className={group === "Reports" ? cardGridStyles + " max-sm:grid-cols-2" : cardGridStyles}>
              {items.map((item) => {
                const preset = operations.get(item.href);
                const target = reportTarget(item.href);
                const reason = availability.missing[item.href] ?? availability.missing[target];
                const partial = Object.keys(item.sections ?? {}).some(
                  (key) => availability.missing[item.href + "#" + key],
                );
                const unconfirmed = availability.unknown.includes(item.href) || availability.unknown.includes(target);
                const readiness = reason ? "unavailable" : unconfirmed ? "unknown" : partial ? "limited" : "ready";
                return (
                  <li key={item.href} className="min-w-0">
                    <Card
                      className="h-full py-0"
                      data-preset={preset?.id}
                      data-readiness={preset ? readiness : undefined}
                    >
                      <CardContent className="flex h-full flex-col gap-2 p-4">
                        <h3 className="flex items-center gap-2 font-medium">
                          <item.icon aria-hidden="true" className="size-4 text-muted-foreground" />
                          <Link
                            prefetch={false}
                            href={item.href + "?" + new URLSearchParams({ store: storeId })}
                            className="underline-offset-4 hover:underline"
                          >
                            {item.label}
                          </Link>
                        </h3>
                        {preset && !reason && (
                          <>
                            <Link
                              prefetch={false}
                              href={presetHref(preset, storeId)}
                              className="w-fit font-medium underline-offset-4 hover:underline"
                            >
                              {preset.question}
                            </Link>
                            <p className="text-sm leading-relaxed text-muted-foreground">{preset.opens}</p>
                          </>
                        )}
                        {reason ? (
                          <p className="text-sm text-muted-foreground">{reason}</p>
                        ) : (
                          (preset || partial || unconfirmed) && (
                            <p
                              className={
                                readiness === "ready" && !partial
                                  ? "mt-auto text-xs text-muted-foreground"
                                  : "mt-auto text-sm font-medium"
                              }
                            >
                              {partial ? "Some sections need data." : READINESS_LABEL[readiness]}
                            </p>
                          )
                        )}
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {PRESET_GROUPS.map((group) => {
        const items = questions.filter(({ preset }) => preset.group === group);
        if (!items.length) return null;
        const heading = `templates-${group.toLowerCase()}`;
        return (
          <section key={group} aria-labelledby={heading} className="flex flex-col gap-3">
            <SectionHeader id={heading} title={group} />
            <ul aria-label={`${group} templates`} className={cardGridStyles}>
              {items.map(({ preset, readiness }) => {
                return (
                  <li key={preset.id} className="min-w-0">
                    <Card className="h-full py-0" data-preset={preset.id} data-readiness={readiness.state}>
                      <CardContent className="flex h-full flex-col gap-2 p-4">
                        <h3 className="font-medium">
                          {/* Opening a report with no rows for this store would only show a blank page. */}
                          {readiness.state === "unavailable" ? (
                            preset.question
                          ) : (
                            <Link
                              prefetch={false}
                              href={presetHref(preset, storeId)}
                              className="underline-offset-4 hover:underline"
                            >
                              {preset.question}
                            </Link>
                          )}
                        </h3>
                        <p className="text-sm text-muted-foreground">{preset.opens}</p>
                        <p className="mt-auto text-sm">
                          <span
                            className={readiness.state === "ready" ? "text-xs text-muted-foreground" : "font-medium"}
                          >
                            {READINESS_LABEL[readiness.state]}
                          </span>
                          {readiness.state !== "ready" && (
                            <span className="text-muted-foreground">: {readiness.reason}</span>
                          )}
                        </p>
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
