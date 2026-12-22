/**
 * Non-secret settings you edit freely: branding, navigation, store labels,
 * and example defaults. Secrets and warehouse coordinates never go here;
 * they are runtime values (see .env.example).
 *
 * Rebranding is this file (name, logo) plus src/styles/tokens.css (colors,
 * fonts, radius) and the app icon at src/app/icon.svg.
 */
import {
  Activity,
  Database,
  Map,
  ImageIcon,
  LayoutDashboard,
  LayoutTemplate,
  Megaphone,
  Package,
  Repeat2,
  ShoppingBag,
  Store,
  Table2,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { TEST_SETTINGS } from "./src/lib/test-settings";

type RequiredRelation = {
  relation: string;
  fields?: readonly string[];
  /**
   * The section still answers when `relation` has no rows for the store (a left join labels what it lacks), so
   * readiness checks only that it is published with `fields`; another relation's rows decide coverage.
   */
  mayBeEmpty?: boolean;
};

type SourceRequirement = RequiredRelation & {
  /** The SourceMedium dataset role publishing `relation` when it is not the transformed dataset. */
  dataset?: "experimental";
  emptyReason?: string;
  waitsForObservation?: boolean;
  alsoRequires?: readonly RequiredRelation[];
};

export type NavItem = {
  href: `/${string}`;
  label: string;
  icon: LucideIcon;
  scope?: "all-stores";
  group?: string;
  comparisons?: boolean;
  requirement?: SourceRequirement;
  sections?: Record<string, SourceRequirement>;
  dataNeeded?: string;
  /** The view reads `sales_channel`, so the sidebar carries the applied sales channel to it. */
  salesChannel?: boolean;
  /**
   * Canonical SourceMedium metric names (dim_semantic_metric_catalog
   * metric_name) this view presents, so "Explore your data" can offer
   * "View in report". Deleting the view's entry removes its links.
   */
  metrics?: readonly string[];
  /**
   * Views inside this report that a URL parameter selects. While one is open the sidebar lists
   * them under the report and marks the open one, and the report's own link returns to its main view.
   */
  subpages?: readonly { label: string; param: string; value: string }[];
};

const agentReplySource = {
  relation: "obt_customer_support_ticket_messages",
  fields: ["sm_ticket_key", "is_message_from_agent", "is_message_public", "message_sent_at"],
};
const inventoryFields = [
  "source_system",
  "inventory_quantity_available",
  "inventory_location_type",
  "is_inventory_default_total_eligible",
  "is_inventory_quantity_eligible",
];
const inventorySource = {
  relation: "obt_inventory_positions",
  emptyReason: "This store has no inventory snapshots yet. Stock levels will appear after the first snapshot arrives.",
};

const mtaOrders = {
  relation: "obt_orders",
  // The journeys a section reads decide whether it has anything to show.
  mayBeEmpty: true,
  fields: [
    "sm_order_key",
    "order_processed_at_local_datetime",
    "sm_channel",
    "is_order_sm_valid",
    "sm_valid_order_index",
    "is_recurring_subscription_order",
    "is_first_subscription_order",
    "sm_order_type",
    "sm_zero_party_attribution_source",
    "sm_order_referrer_domain",
    "sm_order_landing_page",
    "sm_utm_source_medium",
    "sm_utm_campaign",
  ],
} as const;
const healthOrders = { ...mtaOrders, fields: [...mtaOrders.fields, "order_net_revenue", "order_name"] } as const;
const journeyFields = [
  "sm_store_id",
  "purchase_local_datetime",
  "purchase_sm_order_key",
  "sm_event_name",
  "sm_is_purchase_attributable_by",
  "dimension_value",
] as const;
export const appConfig = {
  name: "Store Insights",
  /**
   * An image in /public, such as { src: "/logo.svg", alt: "Acme" }, shown in
   * place of the name (a wordmark or a mark; it fits a 32px-tall slot), or
   * null to show the name. The name is still the browser tab title.
   */
  logo: null as { src: string; alt: string } | null,
  /** Shows the SourceMedium mark and attribution in the footer; template resource links remain available. */
  showSourceMediumAttribution: true,
  /** Numbers and dates are formatted on the server in this locale. */
  locale: "en-US",
  /**
   * Optional reporting ISO override, such as "USD", for this deployment.
   * Leave null to use each store’s store_currency_code from dim_stores.
   * An override labels amounts without converting them.
   */
  currency: null as string | null,
  /** Per-store reporting currency overrides. Null explicitly leaves a store unlabeled. Sample data stays USD. */
  reportingCurrencies: {} as Record<string, string | null>,
  /** The first entry is the home page. A page also needs a feature folder and a route; see the sm-add-page skill. */
  nav: [
    {
      group: "Business",
      href: "/overview",
      dataNeeded: "Commerce data",
      requirement: {
        relation: "rpt_executive_summary_daily",
        fields: ["date", "sm_channel", "order_net_revenue", "order_count"],
      },
      comparisons: true,
      salesChannel: true,
      label: "Overview",
      icon: LayoutDashboard,
      metrics: [
        "order_net_revenue_summary",
        "order_count_summary",
        "total_ad_spend_summary",
        "marketing_efficiency_ratio_summary",
        "website_sessions_summary",
      ],
    },
    {
      group: "Business",
      href: "/live",
      label: "Today (Live)",
      icon: LayoutDashboard,
      dataNeeded: "Live data",
      requirement: { relation: "rpt_live_executive_summary_hourly", fields: ["sm_store_id", "date", "table_built_at"] },
      metrics: [
        "order_count_summary",
        "order_gross_revenue_summary",
        "order_discounts_summary",
        "order_gross_revenue_after_discounts_summary",
        "website_sessions_summary",
        "total_ad_spend_summary",
        "total_ad_impressions",
        "total_ad_clicks",
        "marketing_efficiency_ratio_gross_after_discounts_summary",
      ],
    },
    {
      group: "Business",
      href: "/performance",
      dataNeeded: "Performance data",
      sections: {
        business: {
          relation: "rpt_executive_summary_daily",
          fields: ["date", "sm_channel", "order_net_revenue", "order_count"],
          emptyReason: "Business performance needs daily sales summaries.",
        },
        platforms: {
          relation: "rpt_ad_performance_daily",
          fields: ["date", "sm_channel", "source_system", "ad_spend"],
          emptyReason: "Platform performance needs daily advertising records.",
        },
      },
      comparisons: true,
      salesChannel: true,
      label: "Performance tables",
      icon: Table2,
    },
    {
      group: "Business",
      href: "/stores",
      comparisons: true,
      label: "All stores",
      icon: Store,
      scope: "all-stores",
      dataNeeded: "Commerce data",
      requirement: {
        relation: "rpt_executive_summary_daily",
        fields: ["date", "sm_channel", "order_net_revenue", "order_count", "ad_spend"],
        emptyReason: "None of the stores in this workspace have published sales summaries yet.",
      },
    },
    {
      group: "Marketing",
      href: "/paid-marketing",
      dataNeeded: "Ad performance data",
      requirement: { relation: "rpt_ad_performance_daily", fields: ["date", "source_system", "ad_spend"] },
      comparisons: true,
      label: "Paid marketing",
      icon: Megaphone,
    },
    {
      group: "Marketing",
      href: "/creatives",
      dataNeeded: "Ad creative data",
      requirement: {
        relation: "rpt_ad_performance_daily",
        fields: ["date", "ad_id", "ad_spend", "ad_creative_id", "ad_creative_format"],
      },
      comparisons: true,
      label: "Creatives",
      icon: ImageIcon,
      subpages: [{ label: "Creative assets", param: "view", value: "assets" }],
      metrics: [
        "total_ad_spend",
        "total_ad_clicks",
        "total_ad_impressions",
        "platform_reported_conversions",
        "platform_reported_revenue",
        "platform_return_on_ad_spend",
        "platform_cost_per_conversion",
        "click_through_rate",
      ],
    },
    {
      group: "Attribution",
      href: "/multi-touch-attribution",
      dataNeeded: "Multi-touch attribution data",
      label: "Multi-touch attribution",
      icon: Waypoints,
      sections: {
        "mta-compare": {
          relation: "obt_purchase_journeys_with_mta_models",
          dataset: "experimental",
          fields: [...journeyFields, "first_touch_conversion_impact", "last_touch_conversion_impact"],
          mayBeEmpty: true,
          alsoRequires: [
            // Compare lists every order, so here the orders decide.
            { ...healthOrders, mayBeEmpty: false },
            {
              relation: "fct_order_attribution_signals",
              fields: ["sm_order_key", "order_processed_at", "sm_utm_final_source_priority", "sm_marketing_channel"],
              mayBeEmpty: true,
            },
          ],
          emptyReason: "Compare needs published orders, attribution signals and purchase journeys.",
        },
        "mta-model": {
          relation: "obt_purchase_journeys_with_mta_models",
          dataset: "experimental",
          fields: [
            "sm_store_id",
            "purchase_local_datetime",
            "purchase_sm_order_key",
            "sm_event_name",
            "purchase_order_revenue",
            "dimension_value",
            "sm_is_purchase_attributable_by",
            "unique_dimension_value_count",
            "days_to_conversion",
            "first_touch_conversion_impact",
            "linear_conversion_impact",
            "last_touch_conversion_impact",
            "first_touch_revenue_impact",
            "linear_revenue_impact",
            "last_touch_revenue_impact",
          ],
          alsoRequires: [mtaOrders],
          emptyReason: "This section needs published purchase-journey model credits for this store.",
        },
        "mta-days": {
          relation: "obt_purchase_journeys_with_mta_models",
          dataset: "experimental",
          fields: [
            "sm_store_id",
            "purchase_local_datetime",
            "purchase_sm_order_key",
            "sm_event_name",
            "purchase_order_revenue",
            "dimension_value",
            "sm_is_purchase_attributable_by",
            "unique_dimension_value_count",
            "days_to_conversion",
            "first_touch_conversion_impact",
            "linear_conversion_impact",
            "last_touch_conversion_impact",
            "first_touch_revenue_impact",
            "linear_revenue_impact",
            "last_touch_revenue_impact",
          ],
          alsoRequires: [mtaOrders],
          emptyReason: "This section needs published purchase-journey model credits for this store.",
        },
        "mta-ads": {
          relation: "rpt_ad_attribution_performance_daily",
          dataset: "experimental",
          fields: [
            "sm_store_id",
            "date",
            "sm_channel",
            "source_system",
            "waterfall_level",
            "ad_id",
            "ad_name",
            "ad_campaign_name",
            "ad_campaign_tactic",
            "ad_creative_image_url",
            "ad_spend",
            "sm_first_touch_revenue",
            "sm_linear_revenue",
            "sm_last_touch_revenue",
            "ad_platform_reported_revenue",
          ],
          emptyReason: "This section needs published ad attribution data.",
        },
      },
    },
    {
      group: "Sales",
      href: "/products",
      dataNeeded: "Product sales data",
      requirement: { relation: "obt_order_lines", fields: ["order_processed_at_local_datetime", "product_variant_id"] },
      comparisons: true,
      salesChannel: true,
      label: "Products",
      icon: Package,
    },
    {
      group: "Sales",
      href: "/retention",
      dataNeeded: "Customer purchase data",
      requirement: {
        relation: "rpt_cohort_ltv_by_first_valid_purchase_attribute_no_product_filters",
        fields: ["cohort_month", "months_since_first_order", "cohort_size", "customer_count"],
      },
      label: "Retention",
      icon: Repeat2,
    },
    {
      group: "Sales",
      href: "/geography",
      dataNeeded: "Order shipping data",
      requirement: {
        relation: "obt_orders",
        fields: [
          "order_shipping_country_code",
          "order_shipping_state",
          "is_order_sm_valid",
          "order_processed_at_local_datetime",
        ],
      },
      comparisons: true,
      salesChannel: true,
      label: "Geography",
      icon: Map,
      metrics: ["order_net_revenue", "order_count"],
    },
    {
      group: "Sales",
      href: "/orders",
      dataNeeded: "Order data",
      requirement: { relation: "obt_orders", fields: ["sm_order_key", "order_processed_at_local_datetime"] },
      salesChannel: true,
      label: "Orders",
      icon: ShoppingBag,
    },
    { href: "/templates", label: "Templates", icon: LayoutTemplate, group: "Reference" },
    { href: "/data", label: "Explore your data", icon: Database, group: "Reference" },
    {
      group: "Operations",
      href: "/subscriptions",
      dataNeeded: "Subscription data",
      label: "Subscriptions",
      sections: {
        "subscriber-movement": {
          relation: "rpt_subscriptions_performance_daily",
          fields: [
            "date",
            "subscribers_active",
            "subscribers_first_time",
            "subscribers_returning",
            "churn_active",
            "churn_passive",
          ],
          emptyReason: "This section needs daily subscriber activity for this store.",
        },
        "subscriber-cohorts": {
          relation: "rpt_subscription_signup_cohort_retention",
          fields: ["cohort_month", "months_since_signup", "cohort_size", "retained_subscribers"],
          emptyReason: "This section needs signup cohort history for this store.",
        },
        "cancel-reasons": {
          relation: "obt_subscriptions",
          fields: [
            "variant_id",
            "sku",
            "subscription_cancelled_date",
            "cancellation_reason",
            "product_title",
            "order_interval_frequency",
            "order_interval_unit",
          ],
          emptyReason: "This section needs subscription cancellation dates and reasons for this store.",
        },
        "mrr-exposure": {
          relation: "dim_subscriptions",
          fields: [
            "platform",
            "subscription_currency_code",
            "subscription_mrr",
            "is_dunning",
            "is_active",
            "is_bundle_component",
          ],
          emptyReason: "This section needs current subscription prices and billing status for this store.",
        },
        collections: {
          relation: "obt_subscription_charges",
          fields: [
            "charge_process_date",
            "charge_currency_code",
            "charge_sequence",
            "charge_net_amount",
            "is_settled_charge",
          ],
          emptyReason: "This section needs settled subscription charge records for this store.",
        },
        "billing-queue": {
          relation: "obt_subscription_charges",
          fields: [
            "charge_id",
            "charge_currency_code",
            "charge_amount",
            "charge_scheduled_date",
            "charge_retry_at",
            "reporting_timezone",
            "charge_error_type",
            "charge_status",
            "is_failed",
          ],
          emptyReason: "This section needs charge schedules and payment outcomes for this store.",
        },
        "first-renewal": {
          relation: "obt_subscription_charges",
          fields: [
            "subscriber_id",
            "is_settled_charge",
            "charge_net_amount",
            "charge_processed_at",
            "charge_process_date",
            "charge_id",
            "charge_sequence",
          ],
          emptyReason: "This section needs linked settled charge history for this store.",
        },
        "cohort-value": {
          relation: "obt_subscription_charges",
          fields: [
            "subscriber_id",
            "charge_net_amount",
            "charge_currency_code",
            "charge_process_date",
            "is_settled_charge",
          ],
          emptyReason: "This section needs subscription signup dates and linked settled charges for this store.",
          alsoRequires: [
            {
              relation: "obt_subscriptions",
              fields: ["platform", "subscriber_id", "subscription_created_date"],
            },
          ],
        },
        subscriptions: {
          emptyReason: "Daily subscription records are needed to show active subscriptions, starts and cancellations.",
          relation: "rpt_subscriptions_performance_daily",
          fields: [
            "date",
            "subscriptions_active",
            "subscriptions_new",
            "subscriptions_cancelled",
            "subscriptions_cancelled_passive",
          ],
        },
        "subscription-list": {
          emptyReason: "The list of individual subscriptions needs published subscription records.",
          relation: "obt_subscriptions",
          fields: ["subscription_id", "subscription_status", "subscription_created_at", "subscription_created_date"],
        },
      },
      icon: Repeat2,
    },
    {
      group: "Operations",
      href: "/inventory",
      dataNeeded: "Inventory data",
      label: "Inventory",
      icon: Package,
      sections: {
        inventory: {
          ...inventorySource,
          fields: [
            ...inventoryFields,
            "sku",
            "product_title",
            "inventory_location_name",
            "inventory_snapshot_at",
            "sm_inventory_position_key",
            "inventory_quantity_on_hand",
            "inventory_quantity_committed",
            "inventory_quantity_incoming",
          ],
        },
        "inventory-locations": {
          ...inventorySource,
          fields: [...inventoryFields, "inventory_location_name"],
        },
        "inventory-totals": {
          ...inventorySource,
          fields: [...inventoryFields, "inventory_snapshot_at"],
        },
        "stock-cover": {
          relation: "obt_inventory_positions",
          fields: [
            "sm_product_variant_key",
            "product_title",
            "product_variant_title",
            "sku",
            "inventory_snapshot_at",
            ...inventoryFields,
          ],
          emptyReason: "This section needs matched stock positions and store sales for this store.",
          alsoRequires: [
            {
              relation: "obt_order_lines",
              fields: [
                "sm_product_variant_key",
                "source_system",
                "order_line_quantity",
                "is_order_sm_valid",
                "order_processed_at_local_datetime",
              ],
            },
          ],
        },
        "renewal-stock": {
          relation: "dim_subscriptions",
          fields: [
            "subscription_id",
            "platform",
            "is_active",
            "reporting_timezone",
            "subscription_next_charge_scheduled_date",
            "subscription_quantity",
          ],
          emptyReason: "This section needs scheduled renewals, matched variants and eligible stock for this store.",
          alsoRequires: [
            {
              relation: "obt_subscriptions",
              fields: ["subscription_id", "platform", "sm_product_variant_key", "product_title", "sku"],
            },
            {
              relation: "obt_inventory_positions",
              fields: ["sm_product_variant_key", "product_variant_title", "sku", ...inventoryFields],
            },
          ],
        },
      },
    },
    {
      group: "Operations",
      href: "/customer-service",
      dataNeeded: "Support ticket data",
      label: "Customer service",
      sections: {
        "support-history": {
          relation: "rpt_support_backlog_daily",
          waitsForObservation: true,
          fields: ["snapshot_date", "open_count", "observed_at", "source_system"],
          emptyReason: "Daily observations start after the first warehouse snapshot for this store.",
        },
        "service-quality": {
          relation: "obt_customer_support_tickets",
          fields: [
            "sm_ticket_key",
            "ticket_closed_at_local_datetime",
            "ticket_created_at_local_datetime",
            "source_system",
            "ticket_assignee_team_name",
            "ticket_communication_channel",
            "ticket_created_at",
            "ticket_closed_at",
            "ticket_status",
            "ticket_csat_score",
            "is_ticket_spam",
            "is_ticket_one_touch",
          ],
          emptyReason: "This section needs ticket closures, agent messages and survey fields for this store.",
          alsoRequires: [agentReplySource],
        },
        "closed-tickets": {
          relation: "obt_customer_support_tickets",
          fields: [
            "ticket_closed_at_local_datetime",
            "ticket_created_at_local_datetime",
            "sm_ticket_key",
            "ticket_status",
            "ticket_closed_at",
            "is_ticket_spam",
          ],
          emptyReason: "This section needs ticket close dates for this store.",
        },
        "first-reply": {
          relation: "obt_customer_support_tickets",
          fields: [
            "source_system",
            "sm_ticket_key",
            "ticket_created_at",
            "is_ticket_from_agent",
            "is_ticket_spam",
            "ticket_created_at_local_datetime",
            "ticket_communication_channel",
            "ticket_status",
            "ticket_updated_at",
            "ticket_closed_at",
            "ticket_last_message_at",
          ],
          emptyReason: "This section needs support tickets and agent message timestamps for this store.",
          alsoRequires: [{ ...agentReplySource, fields: [...agentReplySource.fields, "message_created_at"] }],
        },
        "service-age": {
          relation: "obt_customer_support_tickets",
          fields: ["ticket_status", "ticket_created_at", "is_ticket_spam", "ticket_assignee_team_name"],
          emptyReason: "This section needs open support tickets for this store.",
        },
        "customer-service": {
          emptyReason:
            "This store has no support tickets yet. Ticket volume and the open queue will appear once tickets arrive.",
          relation: "obt_customer_support_tickets",
          fields: [
            "sm_ticket_key",
            "ticket_id",
            "ticket_subject",
            "ticket_status",
            "ticket_created_at",
            "ticket_priority",
            "ticket_assignee_team_name",
            "ticket_communication_channel",
            "ticket_assignee_full_name",
            "is_ticket_spam",
            // Required although only a link: see order_admin_url under Fulfillment.
            "ticket_url",
          ],
        },
        "ticket-arrivals": {
          relation: "obt_customer_support_tickets",
          fields: ["ticket_created_at", "ticket_created_at_local_datetime", "sm_ticket_key", "is_ticket_spam"],
          emptyReason: "The ticket arrivals chart needs support tickets with creation dates.",
        },
      },
      icon: Store,
    },
    {
      group: "Attribution",
      href: "/attribution",
      dataNeeded: "Order attribution data",
      label: "Order journeys",
      icon: Megaphone,
      sections: {
        attribution: {
          relation: "fct_order_attribution_signals",
          fields: ["sm_order_key", "order_processed_at", "sm_utm_final_source_priority", "sm_marketing_channel"],
          // Valid orders without signals count as "No signals", so only order rows decide coverage.
          mayBeEmpty: true,
          alsoRequires: [
            {
              relation: "obt_orders",
              fields: ["sm_order_key", "order_processed_at_local_datetime", "is_order_sm_valid"],
            },
          ],
          emptyReason: "Attribution coverage needs valid order records for this store.",
        },

        journeys: {
          relation: "obt_purchase_journeys_with_mta_models",
          dataset: "experimental",
          fields: [
            "purchase_sm_order_key",
            "purchase_local_datetime",
            "dimension_value",
            "sm_event_name",
            "days_to_conversion",
            "first_touch_conversion_impact",
            "linear_conversion_impact",
            "last_touch_conversion_impact",
          ],
          mayBeEmpty: true,
          alsoRequires: [
            {
              relation: "obt_orders",
              fields: [
                "sm_order_key",
                "order_processed_at_local_datetime",
                "is_order_sm_valid",
                "sm_channel",
                "sm_valid_order_index",
                "is_recurring_subscription_order",
              ],
            },
            {
              relation: "fct_order_attribution_signals",
              mayBeEmpty: true,
              fields: [
                "sm_order_key",
                "order_processed_at",
                "sm_utm_final_source_priority",
                "sm_marketing_channel",
                "evidence_type",
                "evidence_source",
                "attribution_signal_parsed",
              ],
            },
          ],
          emptyReason: "Purchase journeys need valid Online DTC orders and published attribution data.",
        },
      },
    },
    {
      group: "Attribution",
      href: "/attribution-health",
      dataNeeded: "Purchase journey data",
      label: "Attribution health",
      icon: Activity,
      comparisons: true,
      sections: {
        health: {
          relation: "obt_purchase_journeys_with_mta_models",
          dataset: "experimental",
          fields: [...journeyFields, "source_system", "is_valid_touch", "attribution_metadata"],
          emptyReason: "This report needs published purchase journeys for this store.",
          alsoRequires: [healthOrders],
        },
        "health-spend": {
          relation: "rpt_ad_attribution_performance_daily",
          dataset: "experimental",
          fields: [
            "sm_store_id",
            "date",
            "sm_channel",
            "source_system",
            "waterfall_level",
            "ad_campaign_id",
            "ad_group_id",
            "ad_id",
            "ad_spend",
            "sm_first_touch_conversions",
            "sm_linear_conversions",
            "sm_last_touch_conversions",
          ],
          emptyReason: "This section needs published ad attribution data.",
        },
      },
    },
    {
      group: "Operations",
      href: "/fulfillment",
      dataNeeded: "Fulfillment data",
      label: "Fulfillment",
      icon: Package,
      sections: {
        fulfillment: {
          relation: "rpt_shopify_order_fulfillment",
          fields: [
            "order_id",
            "order_name",
            "order_created_at",
            "order_product_titles_csv",
            "order_fulfillment_status",
            "fulfillable_quantity",
            "orders_synced_at",
            // Required although only a link: the worklist SQL selects it by name, so a warehouse without it
            // is reported as missing this field here, not as a failed query.
            "order_admin_url",
          ],
          emptyReason:
            "This store has no published Shopify fulfillment records yet. Fulfillment status and outstanding units come from its Shopify orders.",
        },

        "fulfillment-history": {
          relation: "rpt_fulfillment_backlog_daily",
          waitsForObservation: true,
          fields: ["snapshot_date", "open_count", "observed_at"],
          emptyReason: "Daily observations start after the first warehouse snapshot for this store.",
        },
        "shipping-speed": {
          relation: "rpt_shopify_order_fulfillment",
          fields: [
            "order_created_at",
            "first_fulfilled_at",
            "first_in_transit_at",
            "first_delivered_at",
            "order_fulfillment_status",
            "fulfillable_quantity",
          ],
          emptyReason: "This section needs observed fulfillment and delivery timestamps for this store.",
        },
        "fulfillment-age": {
          relation: "rpt_shopify_order_fulfillment",
          fields: ["order_fulfillment_status", "fulfillable_quantity", "order_created_at", "orders_synced_at"],
          emptyReason: "This section needs published Shopify fulfillment records for this store.",
        },
      },
    },
  ] satisfies NavItem[] as NavItem[],
  /** Optional overrides for dim_stores.store_name. Names and brand groups otherwise come from SourceMedium. */
  storeLabels: {} as Record<string, string>,
  /**
   * Date picker defaults: the default range ends yesterday, in the store's SourceMedium time zone.
   * The maximum holds any calendar quarter (92 days), so quarter presets always fit detail views.
   */
  dateRange: { defaultDays: 28, maxDays: 92 },
  /** Summary reports can deliberately cover a full year; detail views retain the shorter limit. */
  summaryMaxDays: 366,
  /**
   * Optional verified sales-channel defaults for Overview, Performance tables, Products and
   * Geography when a link names none. Empty means every valid sales channel, which the filters name.
   * Orders always starts with valid orders on every valid channel.
   */
  defaultSalesChannels: [] as string[],
};

// Test runs set SM_TEST_SETTINGS (next.config.ts carries it into the browser tests' build).
if (process.env.SM_TEST_SETTINGS) Object.assign(appConfig, TEST_SETTINGS);
