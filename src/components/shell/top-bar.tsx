import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { DEMO_EXIT_PATH } from "@/lib/analytics";
import { isPublicDemoVisitor } from "@/lib/auth/authenticate";
import type { Viewer } from "@/lib/auth/require-viewer";
import { buildId, instanceInfo, isHosted, readConfig } from "@/lib/config/env.server";
import { adminHref } from "@/lib/workspace-links.server";
import { AgentPrompt } from "./agent-prompt";
import { ModeChip } from "./mode-chip";
import { STORE_SWITCHER_SLOT } from "@/lib/store-navigation";

export function TopBar({ mode, viewer }: { mode: "sample" | "live"; viewer: Viewer }) {
  const info = instanceInfo();
  const config = readConfig();
  const hosted = isHosted(config);
  const probe = hosted && config.hosted.authMethod === "probe";
  const admin = adminHref(viewer, config);
  return (
    <header
      id="report-top-bar"
      className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center gap-x-1 border-b bg-card/95 px-1 py-1 backdrop-blur sm:gap-3 sm:px-4 lg:h-14 lg:flex-nowrap lg:py-0"
    >
      <SidebarTrigger aria-label="Toggle navigation" />
      {/* Keep a text link when the sidebar only shows icons or is closed. */}
      <Button
        asChild
        size="sm"
        variant="outline"
        className="border-primary/30 bg-accent text-accent-foreground hover:bg-primary/15 md:group-has-[[data-slot=sidebar][data-state=expanded]]/sidebar-wrapper:hidden dark:border-primary/40 dark:bg-accent dark:text-primary dark:hover:bg-primary/20"
      >
        <a href={admin} referrerPolicy="no-referrer">
          <ArrowLeft aria-hidden />
          <span>
            <span className="hidden min-[375px]:inline">
              Back to <span className="hidden xl:inline">SourceMedium </span>
            </span>
            Admin
          </span>
        </a>
      </Button>
      {/* Keep the store legible below the navigation on narrow screens. */}
      <div
        id={STORE_SWITCHER_SLOT}
        className="order-last min-w-0 basis-full lg:order-none lg:min-w-52 lg:flex-1 lg:basis-auto"
      />
      <div className="ml-auto flex min-w-0 items-center justify-end gap-2 sm:flex-1 sm:gap-3 lg:flex-initial">
        {viewer.kind === "access" && (
          <span className="hidden truncate text-sm text-muted-foreground sm:inline" title={viewer.email}>
            {viewer.email}
          </span>
        )}
        {isPublicDemoVisitor(viewer) && (
          <>
            <span className="text-xs text-muted-foreground">
              <span className="max-sm:sr-only">Public </span>
              <span className="max-sm:capitalize">demo</span>
            </span>
            <Button asChild size="sm">
              <a href={DEMO_EXIT_PATH}>
                <span className="max-sm:sr-only">Book a</span> <span className="max-sm:capitalize">walkthrough</span>
              </a>
            </Button>
          </>
        )}
        {!probe && viewer.kind === "sourcemedium" && (viewer.name ?? viewer.email) && (
          <span className="hidden truncate text-sm text-muted-foreground sm:inline" title={viewer.email ?? undefined}>
            {viewer.name ?? viewer.email}
          </span>
        )}
        <AgentPrompt
          mode={mode}
          build={buildId()}
          hosting={hosted ? "sourcemedium" : undefined}
          codeSource={hosted ? config.hosted.codeSource : undefined}
        />
        <ModeChip mode={mode} />
        {(probe || info.environment === "Staging") && (
          <span className="text-xs text-muted-foreground">{probe ? "Staging probe" : "Staging"}</span>
        )}
      </div>
    </header>
  );
}
