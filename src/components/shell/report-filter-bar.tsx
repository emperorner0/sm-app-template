/**
 * The report's filter bar: the store picker from the store list, and the
 * dates and comparison the page applied. It owns its Suspense boundary, so
 * every report state renders the same shape and a navigation keeps the report
 * form mounted; a choice made while the next page loads still submits.
 */
import { Suspense } from "react";
import { ErrorState, WarehouseErrorState } from "@/components/patterns/data-states";
import { StoreSwitcher } from "./store-switcher";
import { FilterBar } from "@/components/shell/filter-bar";
import { Skeleton } from "@/components/ui/skeleton";
import type { StoreOption } from "@/lib/data/stores.server";
import { WarehouseError } from "@/lib/data/warehouse-error";
import { defaultSecondComparison, type ComparisonPlan } from "@/lib/comparison";
import {
  datePresets,
  single,
  withDates,
  withParams,
  type DateRange,
  type ReportDates,
  type SearchParams,
} from "@/lib/filters";
import { formatDateRange } from "@/lib/format";

export type ReportFilterBarProps = {
  roster: Promise<StoreOption[]>;
  storeId: string;
  pathname: string;
  params: SearchParams;
  /** Null when the store's date is unknown, which hides the date controls. */
  range: DateRange | null;
  /** Absent while the report cannot apply dates. */
  dateParams?: ReportDates;
  today: string | null;
  comparisonLabel?: string;
  dates: boolean;
  maxDays?: number;
  /** Present on reports that compare periods; its two slots are the comparison selects. */
  plan?: ComparisonPlan;
  /** The URL's dates are unusable, so the suggested range is shown for applying. */
  dateIssue?: boolean;
  fixedStore: boolean;
  allStores?: boolean;
};

export function ReportFilterBar(props: ReportFilterBarProps) {
  return (
    <Suspense fallback={<Skeleton className="h-9 rounded-md" />}>
      <RosterFilterBar {...props} />
    </Suspense>
  );
}

/** The filter bar once the store list arrives; says so when the URL names a store the warehouse does not have. */
async function RosterFilterBar({ roster, ...props }: ReportFilterBarProps) {
  let stores: StoreOption[];
  try {
    stores = await roster;
  } catch (error) {
    if (!(error instanceof WarehouseError)) throw error;
    return <WarehouseErrorState error={error} />;
  }
  if (stores.some((store) => store.id === props.storeId)) return <StoreFilterBar stores={stores} {...props} />;
  return (
    <div className="flex flex-col gap-2 sm:gap-3">
      <ErrorState
        title="This store is not in the store list"
        remedy={
          props.fixedStore
            ? "The configured store is not one this app lists. Ask the app owner to check APP_STORE_ID."
            : "The link names a store this app does not list. Choose a listed store to continue."
        }
      />
      {stores[0] && <StoreFilterBar stores={stores} {...props} />}
    </div>
  );
}

function StoreFilterBar({
  stores,
  storeId,
  pathname,
  params,
  range,
  dateParams,
  today,
  comparisonLabel,
  dates,
  plan,
  dateIssue = false,
  fixedStore,
  allStores,
  maxDays,
}: Omit<ReportFilterBarProps, "roster"> & { stores: StoreOption[] }) {
  // A view without date controls carries another report's dates without applying its own range limit.
  const applied = dates && dateParams ? withDates(params, dateParams.live) : params;
  const presets =
    dates && today !== null && range !== null
      ? datePresets(today, maxDays).map(({ value, label, quick }) => ({
          label,
          quick,
          href: withParams(pathname, params, {
            store: storeId,
            range: value,
            from: null,
            to: null,
            cursor: null,
            order: null,
          }),
          // Only a rolling range is a preset; fixed dates stay fixed even when they match one.
          active: dateParams?.rolling === true && dateParams.preset === value,
        }))
      : [];
  return (
    <>
      <StoreSwitcher
        stores={stores}
        storeId={storeId}
        pathname={pathname}
        params={{ ...applied, store: storeId }}
        fixedStore={fixedStore}
        allStores={allStores}
      />
      <FilterBar
        key={`${storeId}|${range?.from}|${range?.to}|${plan?.slots[0].mode}|${plan?.slots[1].mode}`}
        pathname={pathname}
        storeId={storeId}
        from={dates ? range?.from : single(applied, "from")}
        to={dates ? range?.to : single(applied, "to")}
        rolling={dateParams?.rolling ?? false}
        preset={single(applied, "range")}
        maxDate={today ?? undefined}
        maxDays={maxDays}
        presets={presets}
        carriedComparison={single(params, "compare")}
        carriedComparison2={single(params, "compare2")}
        comparisonLabel={comparisonLabel}
        dates={dates && today !== null}
        comparison={plan?.slots[0].mode}
        comparison2={plan?.slots[1].mode}
        comparison2Default={plan ? defaultSecondComparison(plan.slots[0].mode, plan.intent) : undefined}
        rangeLabel={range ? formatDateRange(range) : undefined}
        defaultOpen={dateIssue}
      />
    </>
  );
}
