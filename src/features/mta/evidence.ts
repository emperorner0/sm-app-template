import { z } from "zod";
import { bq } from "@/lib/data/decode";
import type { UncreditedReason } from "./health-rows";

export const NEXT_STEP: Record<UncreditedReason, string> = {
  not_tracked: "Check whether the purchase event arrived from the store and whether its order ID matched.",
  purchase_only:
    "Check the tracking source and session stitching. A renewal can legitimately have only a purchase event.",
  email_sms_only:
    "Review Email & SMS credit first. These messages alone do not qualify an order for the channel models.",
  unmatched_tags: "Inspect the visit tags below. If a channel should match, copy the request for SourceMedium support.",
  excluded_channel:
    "Check the page, event and channel eligibility rules. A visit can be excluded even when its channel is normally eligible.",
  untagged: "Check the entry link and redirects for missing tags. A direct visit can be legitimate.",
};
export const GROUPS = {
  different: "Different channel",
  same: "Same channel",
  uncredited: "No journey credit",
  missing: "No clear order source",
} as const;
export type Group = keyof typeof GROUPS;
export const EXAMPLES = 25;
const OrderRow = z.object({
  sample: z.boolean().optional(),
  order_key: bq.string(),
  order_name: bq.string().nullable(),
  processed: bq.string(),
  revenue: bq.numeric().nullable(),
  pair: bq.string().nullable(),
  campaign: bq.string().nullable(),
});
export const EvidenceRow = OrderRow.extend({
  source_system: bq.string().nullable(),
  visit: bq.string().nullable(),
  landing: bq.string().nullable(),
  referrer: bq.string().nullable(),
});
export const CompareRow = OrderRow.extend({
  bucket: z.enum(["different", "same", "uncredited", "missing"]),
  orders: bq.int64(),
  amount: bq.numeric().nullable(),
  winner: bq.string().nullable(),
  first_channel: bq.string().nullable(),
  last_channel: bq.string().nullable(),
});
export type Evidence = z.infer<typeof EvidenceRow>;
export type Compared = z.infer<typeof CompareRow>;
