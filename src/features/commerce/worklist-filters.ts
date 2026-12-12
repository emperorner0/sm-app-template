import { parseChoice, single, type SearchParams } from "@/lib/filters";

/**
 * Open-record age bands, from ticket or order creation. The age charts group by them, the
 * fulfillment worklist filters by them and the sample queue buckets by them, so they agree.
 */
export const AGE_BANDS = [
  { key: "under-1-day", label: "Under 1 day", from: 0, below: 24 },
  { key: "1-2-days", label: "1–2 days", from: 24, below: 48 },
  { key: "2-3-days", label: "2–3 days", from: 48, below: 72 },
  { key: "3-7-days", label: "3–7 days", from: 72, below: 168 },
  { key: "7-30-days", label: "7–30 days", from: 168, below: 720 },
  { key: "30-90-days", label: "30–90 days", from: 720, below: 2160 },
  { key: "90-plus-days", label: "90+ days", from: 2160, below: null },
] as const;
/** A record whose creation time is missing or in the future has no age. */
export const AGE_UNKNOWN = { key: "age-unknown", label: "Age unknown" } as const;
export type AgeKey = (typeof AGE_BANDS)[number]["key"] | typeof AGE_UNKNOWN.key;
const AGE_KEYS: readonly AgeKey[] = [...AGE_BANDS.map((band) => band.key), AGE_UNKNOWN.key];

export const FULFILLMENT_STATUSES = [
  { value: "unfulfilled", label: "Unfulfilled" },
  { value: "partial", label: "Partially fulfilled" },
] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number]["value"];

/**
 * The URL value that selects records with no team, channel, priority or location. Every
 * other value is the warehouse's own text, bound as a query parameter, never SQL.
 */
export const NO_VALUE = "__none__";
export const SEARCH_MAX_LENGTH = 64;
const VALUE_MAX_LENGTH = 100;

/** The current-state lists that take their own filters, each in its section's header. */
export const WORKLISTS = ["fulfillment", "customer-service", "inventory"] as const;
export type Worklist = (typeof WORKLISTS)[number];
export function isWorklist(module: string): module is Worklist {
  return (WORKLISTS as readonly string[]).includes(module);
}

export type WorklistFilters = {
  /** Order name or ID, ticket ID or subject, or SKU or product. */
  search: string | null;
  status: FulfillmentStatus | null;
  age: AgeKey | null;
  priority: string | null;
  team: string | null;
  channel: string | null;
  location: string | null;
  /** One SKU's positions at every location: the inventory drilldown. */
  sku: string | null;
};
export const NO_WORKLIST_FILTERS: WorklistFilters = {
  search: null,
  status: null,
  age: null,
  priority: null,
  team: null,
  channel: null,
  location: null,
  sku: null,
};

/** Each worklist's URL keys, in the order its header shows them. */
export const WORKLIST_PARAMS = {
  fulfillment: { search: "q", status: "status", age: "age" },
  "customer-service": { search: "q", age: "age", priority: "priority", team: "team", channel: "channel" },
  inventory: { search: "q", location: "location", sku: "sku" },
} as const satisfies Record<Worklist, Partial<Record<keyof WorklistFilters, string>>>;

function text(params: SearchParams, name: string, maxLength: number) {
  return single(params, name)?.trim().slice(0, maxLength) || null;
}

/** The applied filters of one worklist. Keys another worklist reads stay unset. */
export function parseWorklistFilters(worklist: Worklist, params: SearchParams): WorklistFilters {
  const filters = {
    ...NO_WORKLIST_FILTERS,
    search: text(params, "q", SEARCH_MAX_LENGTH),
    age:
      "age" in WORKLIST_PARAMS[worklist]
        ? parseChoice<AgeKey | "">(params, "age", [...AGE_KEYS, ""], "") || null
        : null,
  };
  if (worklist === "fulfillment") {
    const status = parseChoice(params, "status", [...FULFILLMENT_STATUSES.map((s) => s.value), ""], "");
    return { ...filters, status: status || null };
  }
  if (worklist === "customer-service")
    return {
      ...filters,
      priority: text(params, "priority", VALUE_MAX_LENGTH),
      team: text(params, "team", VALUE_MAX_LENGTH),
      channel: text(params, "channel", VALUE_MAX_LENGTH),
    };
  return {
    ...filters,
    location: text(params, "location", VALUE_MAX_LENGTH),
    sku: text(params, "sku", VALUE_MAX_LENGTH),
  };
}

export type WorklistRoster = "priority" | "team" | "channel" | "location";
/** A value a worklist can be narrowed to, with its open records; `null` is records without one. */
export type WorklistOption = { roster: WorklistRoster; value: string | null; records: bigint };

export function hasWorklistFilters(filters: WorklistFilters) {
  return Object.values(filters).some((value) => value !== null);
}

/** URL changes that clear every filter of a worklist. */
export function clearWorklistFilters(worklist: Worklist): Record<string, null> {
  return Object.fromEntries(Object.values(WORKLIST_PARAMS[worklist]).map((key) => [key, null]));
}
