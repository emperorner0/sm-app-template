"use client";
import Link from "next/link";
import { withParams, type SearchParams } from "@/lib/filters";
import { useState } from "react";
import { useReportNavigation } from "@/components/shell/report-navigation";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  renewalPatch,
  choices,
  CHOICE_KEYS,
  SCOPE_KEYS,
  SEARCH,
  SEARCH_KEYS,
  TAGS,
  TAG_KEYS,
  scopeParams,
  type OrderScope,
} from "@/lib/attribution-scope";

type Controls = { scope: OrderScope; pathname: string; params: SearchParams };

/** Keep any client-side comparison selection when changing the order population. */
export function RenewalScope({ scope, pathname, params }: Controls) {
  const { presentation } = useReportNavigation();
  const options = [
    ["exclude", "Exclude renewals"],
    ["include", "Include renewals"],
  ] as const;
  return (
    <nav aria-label="Subscription renewals" className="inline-flex rounded-md border p-0.5 text-sm">
      {options.map(([value, label]) => (
        <Link
          key={value}
          prefetch={false}
          href={withParams(pathname, { ...params, ...presentation }, renewalPatch(scope, value))}
          scroll={false}
          aria-current={scope.renewals === value ? "true" : undefined}
          className={
            "rounded px-2.5 py-1 " +
            (scope.renewals === value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground")
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function ScopeControls({ scope, pathname, params }: Controls) {
  const { navigate } = useReportNavigation();
  const active = scopeParams(scope);
  const [expanded, setExpanded] = useState(false);
  const hasMore = Object.keys(active).some((key) => !["purchase", "subscription", "renewals"].includes(key));
  const showMore = expanded || hasMore;
  const reset = Object.fromEntries(SCOPE_KEYS.map((key) => [key, null]));
  const inputs = SEARCH_KEYS.some((key) => scope[key]);
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm md:gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="font-medium">Valid Online DTC orders</strong>
        <span className="text-muted-foreground">By processed date</span>
        <RenewalScope scope={scope} pathname={pathname} params={params} />
        {Object.keys(active).length > 0 && (
          <button className="ml-auto text-primary underline" onClick={() => navigate({ ...reset, reason: null })}>
            Reset order filters
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {CHOICE_KEYS.map((key) => {
          const [title, ...opts] = choices[key];
          return (
            <label
              className={`min-w-0 flex-col gap-1 ${showMore || key === "purchase" || key === "subscription" ? "flex" : "hidden md:flex"}`}
              key={key}
            >
              <span className="text-xs font-medium text-muted-foreground">{title}</span>
              <NativeSelect
                className="h-8 w-full px-1 md:px-2"
                aria-label={title}
                value={scope[key] ?? "all"}
                onChange={(e) =>
                  navigate({
                    [key]: e.target.value === "all" ? null : e.target.value,
                    ...(key === "response" && e.target.value === "missing" ? { survey: null } : {}),
                    ...(key === "subscription" && e.target.value === "recurring" ? { renewals: "include" } : {}),
                  })
                }
              >
                {opts.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </label>
          );
        })}
      </div>
      {!hasMore && (
        <button
          type="button"
          className="text-left text-primary md:hidden"
          aria-expanded={showMore}
          onClick={() => setExpanded(!expanded)}
        >
          {showMore ? "Fewer filters" : "More filters · Cart, survey, tags, referral & landing page"}
        </button>
      )}
      <div className={showMore ? "contents" : "hidden md:contents"}>
        <div className="grid grid-cols-3 items-end gap-2 md:flex md:flex-wrap md:items-center md:gap-x-4">
          {TAG_KEYS.map((key) => (
            <label className="flex min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-1.5" key={key}>
              <span className="text-xs font-medium">{TAGS[key]}</span>
              <NativeSelect
                className="h-8 w-full px-1 md:w-auto md:px-2"
                aria-label={TAGS[key]}
                value={scope[key] ?? "all"}
                onChange={(e) => {
                  const other = key === "none" ? "direct" : "none";
                  navigate({
                    [key]: e.target.value === "all" ? null : e.target.value,
                    ...(key !== "unset" && e.target.value === "only" && scope[other] === "only"
                      ? { [other]: null }
                      : {}),
                  });
                }}
              >
                <option value="all">Include</option>
                <option value="exclude">Exclude</option>
                <option value="only">Only</option>
              </NativeSelect>
            </label>
          ))}
          {TAG_KEYS.every((k) => scope[k] === "exclude") ? (
            <button
              className="col-span-3 justify-self-start text-primary underline"
              onClick={() => navigate({ none: null, direct: null, unset: null })}
            >
              Restore all three
            </button>
          ) : (
            <button
              className="col-span-3 justify-self-start text-primary underline"
              onClick={() => navigate({ none: "exclude", direct: "exclude", unset: "exclude" })}
            >
              Exclude all three
            </button>
          )}
        </div>
        <details open={inputs || undefined} key={JSON.stringify(SEARCH_KEYS.map((key) => scope[key]))}>
          <summary className="cursor-pointer font-medium text-primary">
            Zero-party attribution, referral domain &amp; landing page{inputs ? " · Filtered" : ""}
          </summary>
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const terms = Object.fromEntries(
                SEARCH_KEYS.map((key) => [key, String(data.get(key) ?? "").trim() || null]),
              );
              navigate({ ...terms, ...(terms.survey && scope.response === "missing" ? { response: null } : {}) });
            }}
          >
            {SEARCH_KEYS.map((key) => (
              <label key={key} className="flex min-w-36 flex-1 flex-col gap-1 text-xs font-medium">
                {SEARCH[key]}
                <Input
                  type="search"
                  placeholder="Contains…"
                  name={key}
                  maxLength={200}
                  defaultValue={scope[key] ?? ""}
                />
              </label>
            ))}
            <Button type="submit">Apply filters</Button>
          </form>
        </details>
      </div>
    </div>
  );
}
