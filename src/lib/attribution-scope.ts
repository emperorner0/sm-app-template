import { parseChoice, single, type SearchParams } from "./filters";

export const choices = {
  purchase: ["Purchase", ["all", "All purchases"], ["first", "First order"], ["repeat", "Repeat order"]],
  subscription: [
    "Subscription",
    ["all", "All types"],
    ["first", "First subscription"],
    ["recurring", "Recurring"],
    ["once", "One-time"],
  ],
  cart: ["Cart", ["all", "All carts"], ["mixed", "Subscription & one-time"]],
  response: ["Survey", ["all", "All responses"], ["present", "Answered"], ["missing", "No response"]],
} as const;

export const CHOICE_KEYS = Object.keys(choices) as (keyof typeof choices)[];
export const RENEWAL_CHOICES = [
  ["exclude", "Left out"],
  ["include", "Included"],
] as const;
export const TAG_CHOICES = [
  ["all", "Include"],
  ["exclude", "Exclude"],
  ["only", "Only"],
] as const;
export const TAGS = { none: "(none) / (none)", direct: "(direct) / (none)", unset: "Campaign (not set)" } as const;
export type TagKey = keyof typeof TAGS;
export const TAG_KEYS = Object.keys(TAGS) as TagKey[];
export const SEARCH = {
  survey: "Zero-party attribution",
  referrer: "Referral domain",
  landing: "Order landing page",
} as const;
export const SEARCH_KEYS = Object.keys(SEARCH) as (keyof typeof SEARCH)[];
const FIXED_KEYS = ["renewals", ...CHOICE_KEYS, ...TAG_KEYS] as const;
export const SCOPE_KEYS = [...FIXED_KEYS, ...SEARCH_KEYS] as const;
const term = (params: SearchParams, key: string) => single(params, key)?.trim().slice(0, 200) || undefined;

function choice<T extends string>(
  value: string | undefined,
  [, ...options]: readonly [string, ...(readonly [T, string])[]],
) {
  return options.find(([id]) => id === value)?.[0] ?? "all";
}

export function orderScope(params: SearchParams) {
  const subscription = choice(single(params, "subscription"), choices.subscription);
  const response = choice(single(params, "response"), choices.response);
  const survey = term(params, "survey");
  const tag = (key: string) => parseChoice(params, key, ["exclude", "only", "all"] as const, "all");
  return {
    renewals:
      subscription === "recurring"
        ? ("include" as const)
        : parseChoice(params, "renewals", ["include", "exclude"] as const, "exclude"),
    purchase: choice(single(params, "purchase"), choices.purchase),
    subscription,
    cart: choice(single(params, "cart"), choices.cart),
    // Orders with no response cannot contain the typed answer, so the answer wins.
    response: survey && response === "missing" ? "all" : response,
    survey,
    referrer: term(params, "referrer"),
    landing: term(params, "landing"),
    none: tag("none"),
    direct: tag("direct"),
    unset: tag("unset"),
  };
}

export type OrderScope = Pick<ReturnType<typeof orderScope>, "renewals"> &
  Partial<Omit<ReturnType<typeof orderScope>, "renewals">>;
const defaults = orderScope({});
export function scopeParams(
  scope: OrderScope,
  keys: readonly (keyof OrderScope)[] = SCOPE_KEYS,
): Record<string, string> {
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = scope[key];
      return value && value !== defaults[key] ? [[key, value]] : [];
    }),
  );
}

const NARROWING_KEYS = [...CHOICE_KEYS, ...TAG_KEYS, ...SEARCH_KEYS] as const;
/** The applied filters that narrow the orders. Including renewals adds orders, so it is not one. */
export function narrowed(scope: OrderScope) {
  const active = scopeParams(scope, NARROWING_KEYS);
  return NARROWING_KEYS.filter((key) => key in active);
}

/** Every applied choice in words, one entry per filter, for the Filters button. Renewals always say which way they are. */
export function scopeSummary(scope: OrderScope) {
  return [
    `Renewals ${scope.renewals === "include" ? "included" : "left out"}`,
    ...narrowed(scope).map((key) => {
      if (key === "survey" || key === "referrer" || key === "landing") return `${SEARCH[key]}: ${scope[key]}`;
      if (key === "none" || key === "direct" || key === "unset")
        return scope[key] === "only" ? `Only ${TAGS[key]}` : `Without ${TAGS[key]}`;
      const [title, ...options] = choices[key];
      return `${title}: ${options.find(([value]) => value === scope[key])?.[1]}`;
    }),
  ];
}

/** Keep free-text searches in the report URL. Agent prompts and support drafts only name them. */
export function shareableScope(scope: OrderScope) {
  const filters = scopeParams(scope, FIXED_KEYS);
  return { filters, omissions: SEARCH_KEYS.filter((key) => scope[key]).map((key) => SEARCH[key] + " search") };
}
