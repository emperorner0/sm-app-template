import { CHOICE_KEYS, type OrderScope, SEARCH_KEYS, TAG_KEYS } from "@/lib/attribution-scope";
import { seededRandom } from "@/lib/sample/random";

/** One stable order profile per sample seed, shared by coverage, models and evidence. */
export function profile(seed: string, tracked = true) {
  const renewal = tracked && seededRandom(`mta-health|${seed}`)() < 0.3;
  const random = seededRandom(`order|${seed}`);
  const pick = (values: string[]) => values[Math.floor(random() * values.length)] ?? "";
  const subscription = renewal ? "recurring" : random() < 0.35 ? "first" : "once";
  const pair = pick(["(none) / (none)", "(direct) / (none)", "google / cpc", "meta / paid", "klaviyo / email"]);
  const campaign = random() < 0.35 ? "(not set)" : "winter";
  const survey = pick(["", "Podcast", "Friend", "Instagram", ""]);
  return {
    renewal,
    id: `#${seed.split("|").slice(1).join("").replace("untracked", "U").replaceAll("-", "")}`,
    signal: seededRandom(`signal|${seed}`)(),
    purchase: renewal || random() < 0.35 ? "repeat" : "first",
    subscription,
    cart: subscription !== "once" && random() < 0.3 ? "mixed" : "single",
    response: survey ? "present" : "missing",
    survey,
    referrer: pick(["google.com", "instagram.com", "", "example.org"]),
    landing: pick(["/", "/products/starter", "/collections/all"]),
    source: pick(["email", "meta", "organic_search", "google_search_brand", "referral"]),
    pair,
    campaign,
    none: pair === "(none) / (none)",
    direct: pair === "(direct) / (none)",
    unset: campaign === "(not set)",
  };
}
export function matches(scope: OrderScope, order: ReturnType<typeof profile>) {
  return (
    CHOICE_KEYS.every((k) => !scope[k] || scope[k] === "all" || scope[k] === order[k]) &&
    SEARCH_KEYS.every((k) => order[k].toLowerCase().includes(scope[k]?.toLowerCase() ?? "")) &&
    TAG_KEYS.every((k) => !scope[k] || scope[k] === "all" || (scope[k] === "only") === order[k])
  );
}
