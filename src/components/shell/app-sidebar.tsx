"use client";

/**
 * The navigation, rendered from app.config.ts. On narrow screens the shadcn
 * sidebar becomes a sheet opened from the top bar.
 */
import { Suspense, use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { appConfig, type NavItem } from "@/app.config";
import { SHARED_FILTERS } from "@/lib/filters";
import { LinkPending } from "./pending";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { AppName } from "./app-name";
import { ArrowLeft, BookOpen, ExternalLink, CodeXml } from "lucide-react";
import { SourceMediumMark } from "./source-medium-mark";
import { SOURCEMEDIUM_WEBSITE, TEMPLATE_DOCUMENTATION, TEMPLATE_REPOSITORY } from "@/lib/template";
import type { Theme } from "@/lib/theme";
import { SavedViews } from "./saved-views";
import { ThemeControl } from "./theme-control";

/**
 * The sidebar carries SHARED_FILTERS, keeping the same store and dates when
 * switching views, and the sales channel to views that read it (`salesChannel`),
 * an explicit All included. Other report filters stay with their report: a
 * sidebar link starts the destination report fresh, while supporting detail
 * links inside a report (lib/drill-down.ts) carry a compatible investigation
 * across. All stores is listed once the store list has more than one store, so
 * a one-store app never shows it.
 *
 * Views saved from Share are places to go, so they are listed here, in this
 * browser only. Template links help whoever is setting the app up, so they
 * show on sample data and step aside once it reports on a real store; the
 * Connection page keeps them.
 *
 * Reports the selected store cannot fill move to "Needs data" once its
 * availability check resolves. Navigation never waits for that check: until
 * it resolves, the last result for the same store stands.
 */
export function AppSidebar({
  adminUrl,
  missing,
  fixedStore = false,
  storeCount,
  sample = false,
  theme,
}: {
  adminUrl: string;
  /** Report hrefs the selected store has no data for, from loadModuleAvailability. */
  missing?: Promise<Record<string, string>>;
  fixedStore?: boolean;
  /** How many stores the viewer can see; null when the list could not be read. */
  storeCount: Promise<number | null>;
  sample?: boolean;
  theme: Theme;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-3 py-4 group-data-[collapsible=icon]:px-2">
        <AppName />
      </SidebarHeader>
      <SidebarContent className="md:gap-1">
        {missing ? (
          <StreamedNavGroups
            missing={missing}
            store={searchParams.get("store")}
            fixedStore={fixedStore}
            storeCount={storeCount}
          />
        ) : (
          <NavGroups fixedStore={fixedStore} storeCount={storeCount} />
        )}
        <SavedViews current={`${pathname}?${searchParams.toString()}`} />
      </SidebarContent>
      <SidebarFooter className="gap-2 border-t border-sidebar-border p-2">
        <ThemeControl initialTheme={theme} />
        {sample && (
          <SidebarMenu aria-label="Template resources">
            {[
              { label: "Template docs", href: TEMPLATE_DOCUMENTATION, icon: BookOpen },
              { label: "Template on GitHub", href: TEMPLATE_REPOSITORY, icon: CodeXml },
            ].map(({ label, href, icon: Icon }) => (
              <SidebarMenuItem key={href}>
                <SidebarMenuButton asChild tooltip={label}>
                  <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label} (opens in a new tab)`}>
                    <Icon aria-hidden />
                    <span>{label}</span>
                    <ExternalLink
                      aria-hidden
                      className="ml-auto size-3 text-sidebar-foreground/80 group-data-[collapsible=icon]:hidden"
                    />
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        )}
        {appConfig.showSourceMediumAttribution && (
          <a
            href={SOURCEMEDIUM_WEBSITE}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Built on SourceMedium (opens in a new tab)"
            title="Built on SourceMedium"
            className="flex min-h-11 items-center gap-2.5 rounded-md px-2 text-xs text-sidebar-foreground/80 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <SourceMediumMark className="h-6 w-5 shrink-0 text-sidebar-primary" />
            <span className="group-data-[collapsible=icon]:hidden">Built on SourceMedium</span>
          </a>
        )}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              tooltip="Back to SourceMedium Admin"
              className="h-10 bg-sidebar-accent font-medium text-sidebar-accent-foreground hover:bg-sidebar-primary hover:text-sidebar-primary-foreground"
            >
              <a href={adminUrl} referrerPolicy="no-referrer">
                <ArrowLeft aria-hidden />
                <span>Back to SourceMedium Admin</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

type NavGroupsProps = { fixedStore: boolean; storeCount: Promise<number | null> };
function StreamedNavGroups({
  missing,
  store,
  ...props
}: NavGroupsProps & { missing: Promise<Record<string, string>>; store: string | null }) {
  const [known, setKnown] = useState<{ store: string | null; missing: Record<string, string> }>();
  // Keep the links mounted while availability loads so a keyboard user's focus survives the result.
  useEffect(() => {
    let current = true;
    void missing.then((resolved) => {
      if (current) setKnown({ store, missing: resolved });
    });
    return () => {
      current = false;
    };
  }, [missing, store]);
  return <NavGroups {...props} missing={known?.store === store ? known.missing : undefined} />;
}

function NavGroups({ missing = {}, fixedStore, storeCount }: NavGroupsProps & { missing?: Record<string, string> }) {
  const groupFor = (item: NavItem) => (missing[item.href] ? "Needs data" : (item.group ?? "Reports"));
  const groups = [...new Set(appConfig.nav.map(groupFor))].filter((group) => group !== "Needs data");
  if (appConfig.nav.some((item) => groupFor(item) === "Needs data")) groups.push("Needs data");
  const pathname = usePathname();
  const revealActive = useCallback((link: HTMLAnchorElement | null) => {
    const menu = link?.closest<HTMLElement>('[data-slot="sidebar-content"]');
    if (!link || !menu) return;
    const { top, bottom } = link.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    if (bottom > bounds.bottom) menu.scrollTop += bottom - bounds.bottom;
    else if (top < bounds.top) menu.scrollTop += top - bounds.top;
  }, []);
  const searchParams = useSearchParams();
  const shared = new URLSearchParams();
  for (const name of SHARED_FILTERS) {
    const value = searchParams.get(name);
    if (value) shared.set(name, value);
  }
  return groups.map((group) => (
    <SidebarGroup key={group} className="md:py-0">
      <SidebarGroupLabel className="md:h-6">{group}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="md:gap-0">
          {appConfig.nav
            .filter((item) => groupFor(item) === group && (!fixedStore || item.scope !== "all-stores"))
            .map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              const target = new URLSearchParams(shared);
              if (item.salesChannel && searchParams.has("sales_channel"))
                target.set("sales_channel", searchParams.get("sales_channel") ?? "");
              // A report without period comparisons cannot apply one; dropping it is not a lost filter.
              if (!item.comparisons) {
                target.delete("compare");
                target.delete("compare2");
              }
              const href = active
                ? `${pathname}?${searchParams.toString()}`
                : `${item.href}${target.size ? `?${target}` : ""}`;
              const link = (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    className="gap-2.5 data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground md:h-7.5"
                    asChild
                    isActive={active}
                    tooltip={item.label}
                  >
                    <Link
                      ref={active ? revealActive : undefined}
                      prefetch={false}
                      href={href}
                      aria-current={active ? "page" : undefined}
                    >
                      <item.icon aria-hidden />
                      <span>{item.label}</span>
                      <LinkPending className="ml-auto" />
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
              return item.scope === "all-stores" ? (
                <Suspense key={item.href} fallback={null}>
                  <WithSeveralStores count={storeCount}>{link}</WithSeveralStores>
                </Suspense>
              ) : (
                link
              );
            })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ));
}

/** Shown when the viewer has several stores, or when the list could not be read (as before it was known). */
function WithSeveralStores({ count, children }: { count: Promise<number | null>; children: React.ReactNode }) {
  const stores = use(count);
  return stores === null || stores > 1 ? children : null;
}
