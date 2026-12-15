/** How many rows a list section shows. Its query reads one more, so a longer list comes back marked partial. */
export const LIST_ROWS = 100;

/** Service targets in elapsed hours from creation. Each names the column that counts records finished within it. */
export const TARGET_HOURS = { ship: 48, reply: 24 } as const;
export const SHIPPED_WITHIN = `Shipped within ${TARGET_HOURS.ship} hours (%)` as const;
export const REPLIED_WITHIN = `First replies within ${TARGET_HOURS.reply} hours (%)` as const;

/** A section's rows as strings, and whether a list section had more than it shows. */
export type CommerceRows = { rows: string[][]; truncated: boolean };

/**
 * Each commerce section: its relation, the date column the selected range filters (empty for a
 * section that reads the current state), and its columns. `cached` marks an aggregate that the
 * query cache may serve (docs/data.md#the-query-cache): its key holds the range and any `@today`
 * it counts back from, so its SQL never reads the clock. Record lists, live state and anything
 * that reads the clock read the warehouse on every request. `daily` marks a section with at most one row per day
 * of the range. `list` marks a section that shows at most LIST_ROWS records in its own order and
 * says when there are more.
 */
export const modules = {
  "subscriber-movement": {
    title: "Subscriber movement",
    heading: "Subscriber movement",
    table: "rpt_subscriptions_performance_daily",
    date: "date",
    cached: true,
    daily: true,
    headers: [
      "Date",
      "Active subscribers",
      "First-time subscribers",
      "Returning subscribers",
      "Active churn",
      "Passive churn",
    ],
  },
  "subscriber-cohorts": {
    title: "Subscriber retention by signup month",
    heading: "Subscriber retention by signup month",
    table: "rpt_subscription_signup_cohort_retention",
    date: "",
    scope: "cohorts",
    cached: true,
    headers: [
      "Signup month",
      "Cohort size",
      "Month 1 (%)",
      "Month 2 (%)",
      "Month 3 (%)",
      "Month 6 (%)",
      "Month 12 (%)",
    ],
  },
  "cancel-reasons": {
    title: "Why subscriptions ended",
    heading: "Why subscriptions ended",
    table: "obt_subscriptions",
    date: "subscription_cancelled_date",
    cached: true,
    list: true,
    headers: ["Cancellation reason", "Product", "Variant", "Billing cadence", "Subscriptions ended"],
  },
  "mrr-exposure": {
    title: "Recurring revenue and payment risk",
    heading: "Recurring revenue and payment risk",
    table: "dim_subscriptions",
    date: "",
    headers: [
      "Currency",
      "Provider",
      "Known monthly run rate",
      "Recovery outside active MRR",
      "Recovery inside active MRR",
      "Subscriptions with unknown run rate",
      "Excluded bundle components",
    ],
  },
  collections: {
    title: "Collected subscription revenue",
    heading: "Collected subscription revenue",
    table: "obt_subscription_charges",
    date: "charge_process_date",
    cached: true,
    headers: ["Currency", "Billing type", "Paid charges", "Collected net of refunds"],
  },
  "billing-queue": {
    title: "Upcoming charges and failed payments",
    heading: "Upcoming charges and failed payments",
    table: "obt_subscription_charges",
    date: "",
    headers: [
      "Billing status",
      "Charge",
      "Scheduled date",
      "Currency",
      "Charge amount",
      "Failure reason",
      "Next retry (UTC)",
      "Charges in status",
      "Amount due in status",
    ],
  },
  "first-renewal": {
    title: "First paid renewal within 90 days",
    heading: "First paid renewal within 90 days",
    table: "obt_subscription_charges",
    date: "",
    scope: "cohorts",
    cached: true,
    headers: ["First payment month", "Eligible subscribers", "Paid renewal within 90 days", "Renewal (%)"],
  },
  "cohort-value": {
    title: "Collected value per acquired subscriber",
    heading: "Collected value per acquired subscriber",
    table: "obt_subscription_charges",
    date: "",
    scope: "cohorts",
    cached: true,
    list: true,
    headers: ["Signup month", "Currency", "Cohort size", "90-day net revenue per subscriber"],
  },
  "stock-cover": {
    title: "Which variants will run out first?",
    heading: "Which variants will run out first?",
    table: "obt_inventory_positions",
    date: "",
    list: true,
    headers: [
      "Product",
      "Variant",
      "Available units",
      "Units sold in 28 days",
      "Units sold through other sources",
      "Days of cover",
      "Stock observations",
    ],
  },
  "renewal-stock": {
    title: "Upcoming renewals against available stock",
    heading: "Upcoming renewals against available stock",
    table: "dim_subscriptions",
    date: "",
    list: true,
    headers: ["Product", "Variant", "Units due", "Available units", "Potential shortfall", "Next due", "SKU"],
  },
  "fulfillment-history": {
    title: "Shopify-reported backlog by day",
    heading: "Shopify-reported backlog by day",
    table: "rpt_fulfillment_backlog_daily",
    date: "snapshot_date",
    cached: true,
    daily: true,
    headers: ["UTC date", "Open records", "Latest Shopify update (UTC)"],
  },
  "support-history": {
    title: "Open support tickets by day",
    heading: "Open support tickets by day",
    table: "rpt_support_backlog_daily",
    date: "snapshot_date",
    cached: true,
    daily: true,
    headers: [
      "UTC date",
      "Open records",
      "Latest help desk update (UTC)",
      "Observed help desks",
      "Help desks in period",
    ],
  },
  "service-quality": {
    title: "Resolution time and satisfaction by team",
    heading: "Resolution time and satisfaction by team",
    table: "obt_customer_support_tickets",
    date: "ticket_closed_at_local_datetime",
    cached: true,
    list: true,
    headers: [
      "Help desk",
      "Team",
      "Channel",
      "Closed tickets",
      "Agent-handled tickets",
      "Median resolution, agent-handled tickets (hours)",
      "Single-message closures (%)",
      "Average CSAT",
      "CSAT responses",
      "CSAT response rate (%)",
      "Closed without close time",
    ],
  },
  "closed-tickets": {
    title: "Tickets closed by day",
    heading: "Tickets closed by day",
    table: "obt_customer_support_tickets",
    date: "ticket_closed_at_local_datetime",
    cached: true,
    daily: true,
    headers: ["Date", "Tickets closed", "Closed without close time"],
  },
  "first-reply": {
    title: "Time to first recorded agent response",
    heading: "Time to first recorded agent response",
    table: "obt_customer_support_tickets",
    date: "ticket_created_at_local_datetime",
    cached: true,
    headers: [
      "Help desk",
      "Channel",
      "Tickets opened",
      "Recorded responses",
      "Median first reply (hours)",
      REPLIED_WITHIN,
    ],
  },
  journeys: {
    title: "Online purchase journeys",
    heading: "Online purchase journeys",
    table: "obt_purchase_journeys_with_mta_models",
    dataset: "experimental",
    date: "purchase_local_datetime",
    // Includes the reference for the order evidence link. Never cache individual order data.
    headers: [
      "Cohort",
      "Coverage",
      "First",
      "Last",
      "Channel",
      "Assignment",
      "Orders",
      "First credit",
      "Linear credit",
      "Last credit",
      "Assists",
      "Return paths",
      "Same day",
      "Over a week",
      "Measured",
      "Survey signals",
      "Discount codes",
      "Example key",
      "Example time",
    ],
  },
  "paid-attribution": {
    title: "Paid attribution",
    heading: "Creative performance by touch date",
    table: "rpt_ad_attribution_performance_daily",
    dataset: "experimental",
    date: "date",
    cached: true,
    headers: [
      "Platform",
      "Campaign",
      "Creative",
      "Scope",
      "Spend",
      "Platform conversions",
      "First",
      "Linear",
      "Last",
      "Total placements",
      "Listed spend share",
      "Listed last-touch share",
    ],
  },
  "model-comparison": {
    title: "First-touch and last-touch attribution",
    heading: "First-touch and last-touch attribution",
    table: "obt_purchase_journeys_with_mta_models",
    dataset: "experimental",
    date: "purchase_local_datetime",
    cached: true,
    headers: ["Channel", "First-touch orders", "Last-touch orders"],
  },
  "shipping-speed": {
    title: "Fulfillment and delivery times",
    heading: "Fulfillment and delivery times",
    table: "rpt_shopify_order_fulfillment",
    date: "order_created_at",
    cached: true,
    headers: [
      "Order creation week",
      "Eligible orders",
      "Observed first shipments",
      "Median hours to first shipment",
      "Observed first-shipment deliveries",
      "Median transit hours, first shipment",
      SHIPPED_WITHIN,
    ],
  },
  "fulfillment-age": {
    title: "Orders awaiting fulfillment by age",
    heading: "Orders awaiting fulfillment by age",
    table: "rpt_shopify_order_fulfillment",
    date: "",
    headers: [
      "Age",
      "Open records",
      "Full backlog",
      "Shopify updates through (UTC)",
      "Oldest wait (hours)",
      "Known units remaining",
      "Partially fulfilled orders",
    ],
  },
  "service-age": {
    title: "Open tickets by age",
    heading: "Open tickets by age",
    table: "obt_customer_support_tickets",
    date: "",
    headers: ["Age", "Open records", "Full backlog", "Oldest wait (hours)", "Unassigned team"],
  },

  "ticket-arrivals": {
    title: "Tickets received by creation date",
    heading: "Tickets received by creation date",
    table: "obt_customer_support_tickets",
    date: "ticket_created_at_local_datetime",
    cached: true,
    daily: true,
    headers: ["Created date", "Tickets received"],
  },
  "subscription-list": {
    title: "Recently created subscriptions",
    heading: "Recently created subscriptions",
    table: "obt_subscriptions",
    date: "subscription_created_date",
    list: true,
    headers: ["Subscription", "Status", "Created (UTC)"],
  },
  subscriptions: {
    title: "Subscriptions",
    heading: "Daily subscription health",
    table: "rpt_subscriptions_performance_daily",
    date: "date",
    cached: true,
    daily: true,
    headers: ["Date", "Active subscriptions", "Starts", "Active cancellations", "Passive endings", "Opening active"],
  },
  fulfillment: {
    title: "Fulfillment",
    heading: "Open orders awaiting fulfillment",
    table: "rpt_shopify_order_fulfillment",
    date: "",
    list: true,
    headers: [
      "Order",
      "Products on order",
      "Fulfillment status",
      "Units fulfillable",
      "Waiting time",
      "Shopify updates through (UTC)",
      "Matching records",
      "Shopify admin link",
    ],
  },
  "inventory-locations": {
    title: "Stock by location",
    heading: "Available units by location",
    table: "obt_inventory_positions",
    date: "",
    list: true,
    headers: ["Location", "Available units"],
  },
  "inventory-totals": {
    title: "Stock summary",
    heading: "Current eligible stock",
    table: "obt_inventory_positions",
    date: "",
    headers: [
      "Available units",
      "Out-of-stock positions",
      "Eligible positions",
      "Latest observation (UTC)",
      "Oldest observation (UTC)",
      "Before sales window",
      "Undated positions",
    ],
  },
  inventory: {
    title: "Inventory",
    heading: "Lowest available stock by item and location",
    table: "obt_inventory_positions",
    date: "",
    list: true,
    headers: [
      "SKU",
      "Product",
      "Location",
      "Snapshot (UTC)",
      "Available units",
      "On hand",
      "Committed",
      "Incoming",
      "Matching records",
    ],
  },
  "customer-service": {
    title: "Customer service",
    heading: "Current open tickets, oldest first",
    table: "obt_customer_support_tickets",
    date: "",
    list: true,
    headers: [
      "Ticket",
      "Subject",
      "Status",
      "Waiting time",
      "Priority",
      "Team",
      "Channel",
      "Assignee",
      "Matching records",
      "Help desk link",
    ],
  },
  attribution: {
    title: "Attribution",
    heading: "Orders by published primary attribution channel",
    table: "obt_orders",
    date: "order_processed_at_local_datetime",
    cached: true,
    headers: ["Primary marketing channel", "Eligible orders"],
  },
} as const;
export type CommerceModule = keyof typeof modules;

/**
 * What a section's records cover: the selected dates (a module with a `date`), the current
 * state, or completed signup cohorts. Neither of the last two follows the date picker.
 */
export type SectionScope = "period" | "current" | "cohorts";
export function sectionScope(key: CommerceModule): SectionScope {
  const section = modules[key];
  if (section.date) return "period";
  return "scope" in section ? section.scope : "current";
}

/** Whole hours since creation, displayed consistently in the queue and its headline. */
export function waitingTime(hours: bigint | null): string {
  if (hours === null || hours < 0n) return "Unknown";
  if (hours === 0n) return "Under 1h";
  if (hours < 24n) return hours + "h";
  const remainder = hours % 24n;
  return hours / 24n + "d" + (remainder ? " " + remainder + "h" : "");
}
