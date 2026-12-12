import { Suspense } from "react";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { ReportSearch } from "@/components/patterns/report-search";
import { SelectFilter } from "@/components/patterns/select-filter";
import { REPORT_FILTER_FORM_ID, type ReportFilters } from "@/lib/filters";
import { formatCount, formatLabel } from "@/lib/format";
import { getWorklistOptions } from "./queries";
import {
  AGE_BANDS,
  AGE_UNKNOWN,
  FULFILLMENT_STATUSES,
  NO_VALUE,
  SEARCH_MAX_LENGTH,
  type Worklist,
  type WorklistFilters,
  type WorklistOption,
  type WorklistRoster,
} from "./worklist-filters";

const searches: Record<Worklist, { label: string; placeholder: string }> = {
  fulfillment: { label: "Find an order", placeholder: "Name or number" },
  "customer-service": { label: "Find a ticket", placeholder: "Ticket ID or subject" },
  inventory: { label: "Find stock", placeholder: "SKU or product" },
};
const rosters: Record<WorklistRoster, { label: string; all: string; none: string; name: (value: string) => string }> = {
  priority: { label: "Priority", all: "All priorities", none: "No priority", name: formatLabel },
  team: { label: "Team", all: "All teams", none: "Unassigned", name: (value) => value },
  channel: { label: "Channel", all: "All channels", none: "Unknown channel", name: formatLabel },
  location: { label: "Location", all: "All locations", none: "Unknown location", name: (value) => value },
};
const worklistRosters: Record<Worklist, readonly WorklistRoster[]> = {
  fulfillment: [],
  "customer-service": ["priority", "team", "channel"],
  inventory: ["location"],
};

/** One roster's choices, most open records first. An applied value the roster no longer lists stays selectable. */
function RosterFilter({
  roster,
  value,
  options,
}: {
  roster: WorklistRoster;
  value: string | null;
  options: WorklistOption[];
}) {
  const labels = rosters[roster];
  const name = (option: string) => (option === NO_VALUE ? labels.none : labels.name(option));
  const choices = options
    .filter((option) => option.roster === roster)
    .map((option) => ({
      value: option.value ?? NO_VALUE,
      label: `${name(option.value ?? NO_VALUE)} (${formatCount(option.records)})`,
    }));
  if (value !== null && !choices.some((choice) => choice.value === value))
    choices.unshift({ value, label: name(value) });
  return (
    <SelectFilter
      inline
      name={roster}
      label={labels.label}
      value={value ?? ""}
      options={[{ value: "", label: labels.all }, ...choices]}
    />
  );
}

/**
 * A worklist's filters and search, for its section header. Each applies over the whole open
 * queue on the server, so a record beyond the first 100 can be found. Team, channel, priority
 * and location list the store's own values, loaded in their own region: while they load, or
 * if they fail, the applied values keep submitting with the report form.
 */
export function WorklistControls({
  worklist,
  filters,
  today,
  applied,
}: {
  worklist: Worklist;
  filters: ReportFilters;
  today: string;
  applied: WorklistFilters;
}) {
  const waiting = (
    <SelectFilter
      inline
      name="age"
      label="Waiting"
      value={applied.age ?? ""}
      options={[
        { value: "", label: "Any time" },
        ...AGE_BANDS.map((band) => ({ value: band.key, label: band.label })),
        { value: AGE_UNKNOWN.key, label: AGE_UNKNOWN.label },
      ]}
    />
  );
  const search = <ReportSearch {...searches[worklist]} value={applied.search ?? ""} maxLength={SEARCH_MAX_LENGTH} />;
  if (worklist === "fulfillment")
    return (
      <>
        {search}
        <SelectFilter
          inline
          name="status"
          label="Status"
          value={applied.status ?? ""}
          options={[{ value: "", label: "All statuses" }, ...FULFILLMENT_STATUSES]}
        />
        {waiting}
      </>
    );
  const names = worklistRosters[worklist];
  const roster = (options: WorklistOption[]) => (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {names.map((name) => (
        <RosterFilter key={name} roster={name} value={applied[name]} options={options} />
      ))}
    </div>
  );
  return (
    <>
      {search}
      {worklist === "customer-service" && waiting}
      {applied.sku && <input type="hidden" name="sku" value={applied.sku} form={REPORT_FILTER_FORM_ID} />}
      <Suspense
        key={filters.storeId}
        fallback={
          <>
            {names.map(
              (name) =>
                applied[name] && (
                  <input key={name} type="hidden" name={name} value={applied[name]} form={REPORT_FILTER_FORM_ID} />
                ),
            )}
            <LoadingState variant="control" label="Loading filters" />
          </>
        }
      >
        <DataRegion
          timestamp={false}
          load={() => getWorklistOptions(worklist, filters, today)}
          // An empty roster still offers "All" and any applied value.
          isEmpty={() => false}
          emptyMessage=""
          errorContent={roster([])}
        >
          {roster}
        </DataRegion>
      </Suspense>
    </>
  );
}
