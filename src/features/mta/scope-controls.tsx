"use client";

import { SelectFilter } from "@/components/patterns/select-filter";
import { TypedFilters } from "@/components/patterns/typed-filters";
import { ReportControls } from "@/components/shell/report-controls";
import { useReportNavigation } from "@/components/shell/report-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  choices,
  CHOICE_KEYS,
  narrowed,
  RENEWAL_CHOICES,
  scopeSummary,
  SEARCH,
  SEARCH_KEYS,
  TAG_CHOICES,
  TAG_KEYS,
  TAGS,
  type OrderScope,
  type TagKey,
} from "@/lib/attribution-scope";
import { REPORT_FILTER_FORM_ID } from "@/lib/filters";

const options = (pairs: readonly (readonly [string, string])[]) => pairs.map(([value, label]) => ({ value, label }));
const everyTag = (value: string | null) => Object.fromEntries(TAG_KEYS.map((key) => [key, value]));

/**
 * Which orders the attribution reports read, as the report's one Filters button. `untagged` adds the shortcut
 * that leaves out every untagged order at once; Attribution health omits it, since those are what it explains.
 */
export function ScopeControls({ scope, untagged = false }: { scope: OrderScope; untagged?: boolean }) {
  const { navigate } = useReportNavigation();
  const active = narrowed(scope);
  const allExcluded = TAG_KEYS.every((key) => scope[key] === "exclude");
  /** Keys a choice would contradict, so the order set is never empty by construction. */
  const contradicts = (key: string) => (value: string) => {
    if (key === "renewals" && value === "exclude" && scope.subscription === "recurring") return ["subscription"];
    if (key === "response" && value === "missing") return ["survey"];
    const other = key === "none" ? "direct" : key === "direct" ? "none" : null;
    return other && value === "only" && scope[other] === "only" ? [other] : [];
  };
  const select = (
    key: "renewals" | (typeof CHOICE_KEYS)[number] | TagKey,
    label: string,
    pairs: Parameters<typeof options>[0],
  ) => (
    <SelectFilter
      key={key}
      name={key}
      label={label}
      value={scope[key] ?? "all"}
      options={options(pairs)}
      clear={contradicts(key)}
    />
  );
  return (
    <ReportControls summary={scopeSummary(scope)}>
      <div className="flex w-full flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Valid Online DTC orders by processed date</span>
        {active.length > 0 && (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0"
            onClick={() => navigate({ ...Object.fromEntries(active.map((key) => [key, null])), reason: null })}
          >
            Reset order filters
          </Button>
        )}
      </div>
      {select("renewals", "Subscription renewals", RENEWAL_CHOICES)}
      {CHOICE_KEYS.map((key) => {
        const [label, ...pairs] = choices[key];
        return select(key, label, pairs);
      })}
      <div className="flex w-full flex-wrap items-end gap-4">
        {TAG_KEYS.map((key) => select(key, TAGS[key], TAG_CHOICES))}
        {untagged && (
          <Button type="button" variant="secondary" onClick={() => navigate(everyTag(allExcluded ? null : "exclude"))}>
            {allExcluded ? "Restore all three" : "Exclude all three"}
          </Button>
        )}
      </div>
      <TypedFilters role="group" aria-label="Order text filters" className="flex w-full flex-wrap items-end gap-4">
        {SEARCH_KEYS.map((key) => (
          <label
            key={key}
            className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted-foreground max-sm:w-full"
          >
            {SEARCH[key]}
            <Input
              key={scope[key] ?? ""}
              type="search"
              name={key}
              form={REPORT_FILTER_FORM_ID}
              defaultValue={scope[key] ?? ""}
              maxLength={200}
              placeholder="Contains…"
              className="text-foreground sm:w-56"
            />
          </label>
        ))}
        <Button type="submit" form={REPORT_FILTER_FORM_ID} variant="secondary">
          Apply text
        </Button>
      </TypedFilters>
    </ReportControls>
  );
}
