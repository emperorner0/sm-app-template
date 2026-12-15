import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { commerceStatements } from "../helpers/commerce-statements";

// Set SM_TEST_BIGQUERY_PROJECT to run the actual app SQL in GoogleSQL over inline rows.
// No customer tables are read and no persistent tables are created.
const project = process.env.SM_TEST_BIGQUERY_PROJECT;
it.skipIf(!project)(
  "reconciles commerce metrics against their source records in BigQuery",
  async () => {
    const sections = [
      "inventory-totals",
      "inventory-locations",
      "stock-cover",
      "renewal-stock",
      "mrr-exposure",
      "first-renewal",
      "billing-queue",
      "service-quality",
      "support-history",
      "model-comparison",
    ] as const;
    const statements = Object.entries(await commerceStatements(sections)).map(([key, { query }]) => {
      const inline = query.replace(/`[^\s`]+\.[^\s`]+\.(\w+)`/g, "$1");
      return `SELECT '${key}' AS section, TO_JSON_STRING(ARRAY(SELECT AS STRUCT * FROM (${inline}))) AS result`;
    });
    const source = `WITH
  obt_inventory_positions AS (
    SELECT 'a' AS sm_store_id, *, variant AS product_title, variant AS sm_product_variant_key, variant AS sku,
      CAST(NULL AS STRING) AS product_variant_title,
      inventory_location_type AS inventory_location_name, CURRENT_TIMESTAMP() AS inventory_snapshot_at
    FROM UNNEST([STRUCT('shopify' AS source_system,'red' AS variant,'unknown' AS inventory_location_type,
      -2 AS inventory_quantity_available, FALSE AS is_inventory_default_total_eligible,TRUE AS is_inventory_quantity_eligible),
      ('shopify','blue','unknown',0,FALSE,TRUE),('shopify','gold','unknown',9,FALSE,TRUE),
      ('amazon','red','marketplace_virtual',99,FALSE,FALSE)])
  ), obt_order_lines AS (
    SELECT 'a' AS sm_store_id,'red' AS sm_product_variant_key,'shopify' AS source_system,28 AS order_line_quantity,TRUE AS is_order_sm_valid,
      DATETIME(DATE_SUB(CURRENT_DATE(@zone), INTERVAL 1 DAY)) AS order_processed_at_local_datetime
  ), dim_subscriptions AS (
    SELECT 'a' AS sm_store_id, id AS subscription_id, 'Recharge' AS platform, TRUE AS is_active, TRUE AS is_dunning,
      FALSE AS is_bundle_component, 'USD' AS subscription_currency_code, mrr AS subscription_mrr, 3 AS subscription_quantity,
      CURRENT_DATE(@zone) AS subscription_next_charge_scheduled_date, 'legacy-invalid' AS reporting_timezone
    FROM UNNEST([STRUCT(1 AS id,20 AS mrr),(2,NULL)])
  ), obt_subscriptions AS (
    SELECT 'a' AS sm_store_id,'Recharge' AS platform,id AS subscription_id,'red' AS sm_product_variant_key,'Red' AS product_title,
      'RED-1' AS sku
    FROM UNNEST([1,2]) id
  ), obt_subscription_charges AS (
    SELECT 'a' AS sm_store_id, subscriber AS subscriber_id, id AS charge_id, seq AS charge_sequence,
      IF(subscriber='unprocessed', NULL, processed_at) AS charge_processed_at, TRUE AS is_settled_charge,
      DATE(processed_at,'America/Los_Angeles') AS charge_process_date, 'America/Los_Angeles' AS reporting_timezone,
      cash AS charge_net_amount FROM (SELECT *,TIMESTAMP_ADD(TIMESTAMP('2020-01-31 06:15:00 UTC'), INTERVAL id DAY) AS processed_at FROM UNNEST([STRUCT('zero' AS subscriber,1 AS id,'first' AS seq,0 AS cash),
      ('zero',2,'recurring',0),('partial',1,'first',20),('partial',2,'recurring',15),
      ('refunded',1,'first',20),('refunded',2,'recurring',0),('unprocessed',1,'first',20)]))
    FULL OUTER UNION ALL BY NAME
    SELECT 'a' AS sm_store_id,id AS charge_id,zone AS reporting_timezone, day AS charge_scheduled_date, FALSE AS is_failed,
      'queued' AS charge_status, 'USD' AS charge_currency_code, 20 AS charge_amount, CAST(NULL AS STRING) AS charge_error_type,
      CAST(NULL AS TIMESTAMP) AS charge_retry_at
    FROM UNNEST([STRUCT(11 AS id,'Pacific/Pago_Pago' AS zone, CURRENT_DATE('Pacific/Pago_Pago') AS day),
      (12,'Pacific/Kiritimati',DATE_ADD(CURRENT_DATE('Pacific/Kiritimati'),INTERVAL 29 DAY)),
      (13,'legacy-invalid',CURRENT_DATE(@zone))])
  ), obt_customer_support_tickets AS (
    SELECT 'a' AS sm_store_id, 'gorgias' AS source_system,'Team' AS ticket_assignee_team_name,'email' AS ticket_communication_channel,
      CAST(minutes AS STRING) AS sm_ticket_key, FALSE AS is_ticket_spam, FALSE AS is_ticket_one_touch,
      5 AS ticket_csat_score, DATETIME('2020-01-02') AS ticket_closed_at_local_datetime, DATETIME('2020-01-01') AS ticket_created_at_local_datetime,
      TIMESTAMP('2020-01-01') AS ticket_created_at,TIMESTAMP_ADD(TIMESTAMP('2020-01-01'),INTERVAL minutes MINUTE) AS ticket_closed_at, status AS ticket_status
    FROM UNNEST([STRUCT(48 AS minutes,'closed' AS status),(-60,'closed'),(900,'open')])
  ), obt_customer_support_ticket_messages AS (
    SELECT 'a' AS sm_store_id, key AS sm_ticket_key, TRUE AS is_message_from_agent, TRUE AS is_message_public,
      TIMESTAMP('2020-01-01 00:30:00') AS message_sent_at
    FROM UNNEST(['48', '-60']) key
  ), rpt_support_backlog_daily AS (
    SELECT 'a' AS sm_store_id, source_system, DATE(day) AS snapshot_date,TIMESTAMP(day) AS observed_at,open_count
    FROM UNNEST([STRUCT('gorgias' AS source_system,'2020-01-01' AS day,2 AS open_count),('richpanel','2020-01-01',80),('gorgias','2020-01-02',2)])
  ), obt_purchase_journeys_with_mta_models AS (
    SELECT 'a' AS sm_store_id, DATETIME('2020-01-05') AS purchase_local_datetime,
      STRUCT(CAST(i AS STRING) AS marketing_channel) AS dimension_value,
      STRUCT(IF(i>0,1,0) AS marketing_channel) AS first_touch_conversion_impact,
      STRUCT(IF(i=0,105,0) AS marketing_channel) AS last_touch_conversion_impact FROM UNNEST(GENERATE_ARRAY(0,105)) i
  )`;
    const output = execFileSync(
      "bq",
      [
        "--quiet",
        `--project_id=${project}`,
        "--format=json",
        "query",
        "--use_legacy_sql=false",
        "--maximum_bytes_billed=10000000",
        "--parameter=store_id:STRING:a",
        "--parameter=zone:STRING:America/New_York",
        "--parameter=from:DATE:2020-01-01",
        "--parameter=to:DATE:2020-01-31",
        // The store's today; cached cohort sections count through the day before it.
        `--parameter=today:DATE:${new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())}`,
      ],
      {
        input: source + "\n" + statements.join("\nUNION ALL\n"),
        encoding: "utf8",
        timeout: 50_000,
      },
    );
    const data = Object.fromEntries(
      (JSON.parse(output) as { section: string; result: string }[]).map(({ section, result }) => [
        section,
        JSON.parse(result),
      ]),
    );
    expect(data["inventory-totals"]).toMatchObject([
      { available_units: 7, out_of_stock_positions: 2, eligible_positions: 3 },
    ]);
    expect(data["inventory-locations"]).toMatchObject([{ available_units: 7 }]);
    expect(data["stock-cover"][0]).toMatchObject({
      variant: "red",
      available_units: -2,
      cover_days: 0,
      sold_units: 28,
      other_source_units: 0,
    });
    expect(data["renewal-stock"]).toMatchObject([{ due_units: 6, available_units: -2, short_units: 8 }]);
    // Totals add the known run rate; the unknown count names the subscription without one.
    expect(data["mrr-exposure"]).toMatchObject([
      { monthly_run_rate: 20, at_risk_mrr: 20, unknown_mrr_subscriptions: 1 },
    ]);
    // Feb 1 at 06:15 UTC is still Jan 31 in the charge's Los Angeles reporting calendar.
    expect(data["first-renewal"]).toMatchObject([
      { signup_month: "2020-01-01", eligible_people: 2, renewed_people: 1, renewal_pct: 50 },
    ]);
    // The two valid zones always straddle a date boundary. The legacy label uses the selected store's zone.
    expect(data["billing-queue"].map((row: { charge: number }) => row.charge).sort()).toEqual([11, 12, 13]);
    // The open ticket with a close time is not closed; the median needs a valid interval and an agent reply.
    expect(data["service-quality"]).toMatchObject([{ closed_count: 2, agent_handled: 1, resolution_hours: 0.8 }]);
    expect(data["support-history"]).toMatchObject([
      { open_count: null, observed_desks: 1, period_desks: 2 },
      { open_count: 82, observed_desks: 2, period_desks: 2 },
    ]);
    const channels = data["model-comparison"] as { channel: string; first_credit: number; last_credit: number }[];
    expect(channels).toHaveLength(100);
    expect(channels[0]).toMatchObject({ channel: "0", first_credit: 0, last_credit: 105 });
    expect(channels.at(-1)?.channel).toBe("All other channels");
    expect(channels.reduce((sum, row) => sum + row.first_credit, 0)).toBe(105);
    expect(channels.reduce((sum, row) => sum + row.last_credit, 0)).toBe(105);
  },
  60_000,
);
