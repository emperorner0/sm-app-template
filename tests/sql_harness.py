"""Runs the app's own statements over small offline fixtures: GoogleSQL transpiled by sqlglot and executed on
DuckDB. No warehouse is read. Each tests/test_*_sql.py captures its report's statements with emit_statements().
"""
import json
import os
import subprocess
import tempfile
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

import duckdb
from sqlglot import exp, parse_one

ROOT = Path(__file__).resolve().parents[1]
# Fixed "now": 10:00 in New York on Dec 1, so the store's today is 2026-12-01.
NOW = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)
TODAY = date(2026, 12, 1)
PERIOD = {"from": date(2026, 11, 1), "to": date(2026, 11, 30)}


def emit_statements(capture):
    """The app's own statements, captured through the fake BigQuery by the vitest test `capture`."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "statements.json"
        subprocess.run(
            ["node", "node_modules/vitest/vitest.mjs", "run", "--project", "node", capture],
            cwd=ROOT, check=True, stdout=subprocess.DEVNULL,
            env={**os.environ, "SM_SQL_OUT": str(out)},
        )
        return json.loads(out.read_text())


# Every column the reports read, per relation; tests insert only the columns a case needs.
TABLES = {
    "sm_transformed_v2.obt_customer_support_tickets": """sm_store_id VARCHAR, sm_ticket_key VARCHAR,
        ticket_id VARCHAR, ticket_subject VARCHAR, ticket_url VARCHAR, source_system VARCHAR, ticket_status VARCHAR, is_ticket_spam BOOLEAN, is_ticket_one_touch BOOLEAN,
        is_ticket_from_agent BOOLEAN, ticket_created_at TIMESTAMPTZ, ticket_closed_at TIMESTAMPTZ,
        ticket_updated_at TIMESTAMPTZ, ticket_last_message_at TIMESTAMPTZ,
        ticket_created_at_local_datetime TIMESTAMP, ticket_closed_at_local_datetime TIMESTAMP,
        ticket_assignee_team_name VARCHAR, ticket_assignee_full_name VARCHAR, ticket_priority VARCHAR,
        ticket_communication_channel VARCHAR, ticket_csat_score BIGINT""",
    "sm_transformed_v2.obt_customer_support_ticket_messages": """sm_store_id VARCHAR, sm_ticket_key VARCHAR,
        is_message_from_agent BOOLEAN, is_message_public BOOLEAN, message_sent_at TIMESTAMPTZ, message_created_at TIMESTAMPTZ""",
    "sm_transformed_v2.rpt_support_backlog_daily": """sm_store_id VARCHAR, source_system VARCHAR,
        snapshot_date DATE, open_count BIGINT, observed_at TIMESTAMPTZ""",
    "sm_transformed_v2.rpt_fulfillment_backlog_daily": """sm_store_id VARCHAR, snapshot_date DATE,
        open_count BIGINT, observed_at TIMESTAMPTZ""",
    "sm_transformed_v2.rpt_shopify_order_fulfillment": """sm_store_id VARCHAR, order_id VARCHAR,
        order_name VARCHAR, order_product_titles_csv VARCHAR, order_fulfillment_status VARCHAR,
        fulfillable_quantity BIGINT, order_created_at TIMESTAMPTZ, orders_synced_at TIMESTAMPTZ,
        first_fulfilled_at TIMESTAMPTZ, first_in_transit_at TIMESTAMPTZ, first_delivered_at TIMESTAMPTZ,
        order_admin_url VARCHAR""",
    "sm_transformed_v2.obt_subscription_charges": """sm_store_id VARCHAR, charge_id VARCHAR,
        subscriber_id VARCHAR, charge_sequence VARCHAR, charge_status VARCHAR, is_failed BOOLEAN,
        is_settled_charge BOOLEAN, charge_amount DECIMAL(18,2), charge_net_amount DECIMAL(18,2),
        charge_currency_code VARCHAR, charge_error_type VARCHAR, charge_scheduled_date DATE,
        charge_retry_at TIMESTAMPTZ, charge_processed_at TIMESTAMPTZ, charge_process_date DATE,
        reporting_timezone VARCHAR""",
    "sm_transformed_v2.dim_subscriptions": """sm_store_id VARCHAR, subscription_id VARCHAR, platform VARCHAR,
        is_active BOOLEAN, is_dunning BOOLEAN, is_bundle_component BOOLEAN, subscription_currency_code VARCHAR,
        subscription_mrr DOUBLE, subscription_quantity BIGINT, subscription_next_charge_scheduled_date DATE,
        reporting_timezone VARCHAR""",
    "sm_transformed_v2.obt_subscriptions": """sm_store_id VARCHAR, subscription_id VARCHAR,
        subscriber_id VARCHAR, platform VARCHAR, sm_product_variant_key VARCHAR, product_title VARCHAR,
        sku VARCHAR, variant_id VARCHAR, cancellation_reason VARCHAR, subscription_cancelled_date DATE,
        order_interval_frequency BIGINT, order_interval_unit VARCHAR, subscription_created_date DATE,
        subscription_created_at TIMESTAMPTZ, subscription_status VARCHAR, reporting_timezone VARCHAR""",
    "sm_transformed_v2.rpt_subscriptions_performance_daily": """sm_store_id VARCHAR, date DATE,
        subscribers_active BIGINT, subscribers_first_time BIGINT, subscribers_returning BIGINT,
        churn_active BIGINT, churn_passive BIGINT, subscriptions_active BIGINT, subscriptions_new BIGINT,
        subscriptions_cancelled BIGINT, subscriptions_cancelled_passive BIGINT""",
    "sm_transformed_v2.rpt_subscription_signup_cohort_retention": """sm_store_id VARCHAR, cohort_month DATE,
        months_since_signup BIGINT, cohort_size BIGINT, retained_subscribers BIGINT, reporting_timezone VARCHAR""",
    "sm_transformed_v2.obt_inventory_positions": """sm_store_id VARCHAR, sm_inventory_position_key VARCHAR,
        sm_product_variant_key VARCHAR, source_system VARCHAR, sku VARCHAR, product_title VARCHAR,
        product_variant_title VARCHAR, inventory_location_name VARCHAR, inventory_location_type VARCHAR,
        inventory_quantity_available BIGINT, inventory_quantity_on_hand BIGINT, inventory_quantity_committed BIGINT,
        inventory_quantity_incoming BIGINT, is_inventory_default_total_eligible BOOLEAN,
        is_inventory_quantity_eligible BOOLEAN, inventory_snapshot_at TIMESTAMPTZ""",
    "sm_transformed_v2.obt_order_lines": """sm_store_id VARCHAR, sm_product_variant_key VARCHAR,
        source_system VARCHAR, order_line_quantity DECIMAL(18,2), is_order_sm_valid BOOLEAN,
        order_processed_at_local_datetime TIMESTAMP""",
    "sm_transformed_v2.obt_orders": """sm_store_id VARCHAR, sm_order_key VARCHAR, order_name VARCHAR,
        order_processed_at_local_datetime TIMESTAMP, is_order_sm_valid BOOLEAN, sm_valid_order_index BIGINT,
        sm_channel VARCHAR, is_recurring_subscription_order BOOLEAN, is_first_subscription_order BOOLEAN,
        sm_order_type VARCHAR, order_net_revenue DECIMAL(18,2), sm_zero_party_attribution_source VARCHAR,
        sm_order_referrer_domain VARCHAR, sm_order_landing_page VARCHAR, sm_utm_source_medium VARCHAR, sm_utm_campaign VARCHAR""",
    "sm_transformed_v2.fct_order_attribution_signals": """sm_store_id VARCHAR, sm_order_key VARCHAR,
        order_processed_at TIMESTAMPTZ, sm_utm_final_source_priority BIGINT, sm_marketing_channel VARCHAR, evidence_type VARCHAR,evidence_source VARCHAR, attribution_signal_parsed VARCHAR""",
    # Delivery publishes the purchase-journey models in the experimental dataset, not the transformed one.
    "sm_experimental.obt_purchase_journeys_with_mta_models": """sm_store_id VARCHAR,
        purchase_sm_order_key VARCHAR, sm_event_name VARCHAR, days_to_conversion STRUCT(marketing_channel BIGINT, ad BIGINT),
        linear_conversion_impact STRUCT(marketing_channel DOUBLE, ad DOUBLE), purchase_local_datetime TIMESTAMP,
        dimension_value STRUCT(marketing_channel VARCHAR, ad VARCHAR),
        first_touch_conversion_impact STRUCT(marketing_channel BIGINT, ad BIGINT),
        last_touch_conversion_impact STRUCT(marketing_channel BIGINT, ad BIGINT), source_system VARCHAR,
        sm_is_purchase_attributable_by STRUCT(marketing_channels BOOLEAN, ads BOOLEAN, campaigns BOOLEAN, ad_groups BOOLEAN, landing_pages BOOLEAN, email_sms BOOLEAN),
        is_valid_touch STRUCT(marketing_channel_all BOOLEAN),
        attribution_metadata STRUCT(event_utm_source VARCHAR, event_utm_medium VARCHAR, event_referrer_domain VARCHAR),
        purchase_order_revenue DECIMAL(18,2), unique_dimension_value_count STRUCT(marketing_channels BIGINT, ads BIGINT),
        first_touch_revenue_impact STRUCT(marketing_channel DOUBLE, ad DOUBLE), linear_revenue_impact STRUCT(marketing_channel DOUBLE, ad DOUBLE),
        last_touch_revenue_impact STRUCT(marketing_channel DOUBLE, ad DOUBLE)""",
    "sm_experimental.rpt_ad_attribution_performance_daily": """sm_store_id VARCHAR, date DATE, sm_channel VARCHAR,
        source_system VARCHAR, waterfall_level VARCHAR, ad_id VARCHAR, ad_name VARCHAR, ad_group_id VARCHAR,
        ad_campaign_id VARCHAR, ad_campaign_name VARCHAR, sm_first_touch_conversions BIGINT, sm_linear_conversions DOUBLE,
        sm_last_touch_conversions BIGINT, ad_campaign_tactic VARCHAR, ad_creative_image_url VARCHAR, ad_spend DECIMAL(18,2),
        sm_first_touch_revenue DECIMAL(18,2), sm_linear_revenue DOUBLE, sm_last_touch_revenue DECIMAL(18,2),
        ad_platform_reported_revenue DOUBLE""",
}
SECONDS = {"SECOND": 1, "MINUTE": 60, "HOUR": 3600}
# Values for the worklist filters a filtered statement binds, unless a test names its own.
FILTER_DEFAULTS = dict(status="none", age_from=0, age_below=0, search="none", priority="none", team="none",
                       channel="none", location="none", sku="none", min_values=1, include_renewals=False,
                       compare=False, compare_b=False, start_date=PERIOD["from"], end_date=PERIOD["to"],
                       baseline_from=PERIOD["from"], baseline_to=PERIOD["to"], second_from=PERIOD["from"], second_to=PERIOD["to"],
                       subscription="all", purchase="all", cart="all", response="all", survey="", referrer="", landing="",
                       none="all", direct="all", unset="all", reason="unmatched_tags")


def duckdb_sql(statement, params):
    tree = parse_one(statement["query"], read="bigquery")

    def bind(node):
        # `project.dataset.table` becomes `dataset.table`; parameters and the clock become literals.
        if isinstance(node, exp.Table) and node.args.get("catalog"):
            node = node.copy()
            node.set("catalog", None)
            return node
        if isinstance(node, exp.Parameter):
            value = params[node.name]
            if isinstance(value, bool):
                return exp.Boolean(this=value)
            if isinstance(value, date):
                return exp.cast(exp.Literal.string(value.isoformat()), "DATE")
            return exp.Literal.number(value) if isinstance(value, int) else exp.Literal.string(value)
        if isinstance(node, exp.CurrentTimestamp):
            return exp.cast(exp.Literal.string(NOW.isoformat()), "TIMESTAMPTZ")
        return node

    def syntax(node):
        # BigQuery semantics DuckDB spells differently: SAFE.DATE(ts, zone) is NULL for an unknown zone,
        # TIMESTAMP_DIFF truncates elapsed time (DuckDB counts boundaries), CURRENT_DATE(zone) is the
        # zone's date, and APPROX_QUANTILES(x, 100)[OFFSET(50)] is the median (exact on these fixtures).
        if isinstance(node, exp.SafeFunc) and isinstance(node.this, exp.Date) and node.this.args.get("zone"):
            return exp.Anonymous(this="bq_safe_date", expressions=[node.this.this.copy(), node.this.args["zone"].copy()])
        if isinstance(node, exp.TimestampDiff):
            return exp.Anonymous(this="bq_timestamp_diff", expressions=[
                node.this.copy(), node.expression.copy(), exp.Literal.number(SECONDS[node.unit.name.upper()])])
        if isinstance(node, exp.CurrentDate) and node.this is not None:
            return exp.Anonymous(this="bq_safe_date", expressions=[
                exp.cast(exp.Literal.string(NOW.isoformat()), "TIMESTAMPTZ"), node.this.copy()])
        if isinstance(node, exp.Bracket) and isinstance(node.this, exp.ApproxQuantiles):
            buckets, offset = int(node.this.expression.name), int(node.expressions[0].name)
            return exp.Anonymous(this="quantile_disc", expressions=[
                node.this.this.copy(), exp.Literal.number(offset / buckets)])
        # APPROX_TOP_COUNT(x, 1)[SAFE_OFFSET(0)].value is the most frequent value.
        if isinstance(node, exp.Dot) and isinstance(node.this, exp.Bracket) and isinstance(node.this.this, exp.ApproxTopK):
            return exp.Anonymous(this="mode", expressions=[node.this.this.this.copy()])
        # ARRAY_AGG(x ORDER BY y LIMIT 1)[SAFE_OFFSET(0)]: DuckDB takes no LIMIT there, and only the first is read.
        if isinstance(node, exp.ArrayAgg) and isinstance(node.this, exp.Limit):
            node = node.copy()
            node.set("this", node.this.this)
            return node
        if isinstance(node, exp.WeekStart) and node.this.name == "MONDAY":
            return exp.var("WEEK")
        return node

    return tree.transform(bind).transform(syntax).sql("duckdb")


class SqlCase(unittest.TestCase):
    """An empty warehouse per test. A subclass names its captured `statements`."""
    statements = {}

    def setUp(self):
        self.db = duckdb.connect()
        self.addCleanup(self.db.close)
        self.db.execute("""
          SET TimeZone = 'UTC';
          CREATE SCHEMA sm_transformed_v2;
          CREATE SCHEMA sm_experimental;
          CREATE MACRO bq_safe_date(ts, zone) AS (
            CAST(timezone(IF(zone IN (SELECT name FROM pg_timezone_names()), zone, NULL), ts) AS DATE)
          );
          CREATE MACRO bq_timestamp_diff(a, b, seconds) AS (CAST(trunc((epoch(a) - epoch(b)) / seconds) AS BIGINT));
        """)
        for name, columns in TABLES.items():
            self.db.execute(f"CREATE TABLE {name} ({columns})")

    def insert(self, table, rows):
        for row in rows:
            row = {"sm_store_id": "a", **row}
            relation = next(name for name in TABLES if name.endswith("." + table))
            self.db.execute(f"INSERT INTO {relation} ({', '.join(row)}) VALUES ({', '.join('?' for _ in row)})",
                            list(row.values()))

    def query(self, key, **params):
        values = {"store_id": "a", "zone": "America/New_York", "today": TODAY, **PERIOD, **FILTER_DEFAULTS, **params}
        result = self.db.execute(duckdb_sql(self.statements[key], values))
        return [dict(zip([column[0] for column in result.description], row)) for row in result.fetchall()]


# The columns BigQuery can skip a history table's data by, as reporting_queries lays each out: a
# partitioned table's partition column, or the columns after the store an unpartitioned table is
# clustered by. Clustering a partitioned table skips nothing here: a customer's monthly partitions are
# far under the 64 MB BigQuery needs before clustering prunes. A table not listed holds current state
# (inventory positions). The Metabase template's tests/test_installed_sql.py checks its cards the same way.
BOUNDS = {
    "fct_order_attribution_signals": {"order_processed_at"},
    "obt_customer_support_tickets": {"ticket_created_at"},
    "obt_customer_support_ticket_messages": {"message_created_at"},
    "obt_order_lines": {"order_processed_at_local_datetime"},
    "obt_orders": {"order_processed_at_local_datetime"},
    "obt_purchase_journeys_with_mta_models": {"purchase_local_datetime"},
    "rpt_ad_attribution_performance_daily": {"date"},
    "obt_subscription_charges": {"charge_created_at"},
    "obt_subscriptions": {"subscription_created_at"},
    "dim_subscriptions": {"subscription_created_at"},
    "rpt_fulfillment_backlog_daily": {"snapshot_date"},
    "rpt_subscription_signup_cohort_retention": {"cohort_month"},
    "rpt_subscriptions_performance_daily": {"date"},
    "rpt_support_backlog_daily": {"snapshot_date"},
    "rpt_shopify_order_fulfillment": {"order_fulfillment_status", "order_created_at"},
}


def unbounded_reads(statement):
    """The history tables a statement reads with no bound BigQuery can prune by: a comparison of the
    bounding column (or a column a subquery derives from it) with constants and parameters, in the WHERE
    of the SELECT that reads the table or of one wrapping it as a subquery."""
    tree = parse_one(statement["query"], read="bigquery")

    def constant(node):
        return not node.find(exp.Subquery, exp.Select, exp.Column)

    def bounds(condition, columns):
        if isinstance(condition, exp.Paren):
            return bounds(condition.this, columns)
        if isinstance(condition, exp.And):
            return bounds(condition.left, columns) or bounds(condition.right, columns)
        if isinstance(condition, exp.Or):
            return bounds(condition.left, columns) and bounds(condition.right, columns)
        subject = lambda node: any(column.name in columns for column in node.find_all(exp.Column)) and not constant(node)
        if isinstance(condition, exp.Between):
            return subject(condition.this) and constant(condition.args["low"]) and constant(condition.args["high"])
        # The rows with no value sit in one partition of their own.
        if isinstance(condition, exp.Is) and isinstance(condition.expression, exp.Null):
            return subject(condition.this)
        # A list of values bounds; a subquery is planned with the read and does not.
        if isinstance(condition, exp.In):
            return (not condition.args.get("query") and bool(condition.expressions) and subject(condition.this)
                    and all(constant(value) for value in condition.expressions))
        if isinstance(condition, (exp.EQ, exp.GT, exp.GTE, exp.LT, exp.LTE)):
            return (subject(condition.left) and constant(condition.right)) or (subject(condition.right) and constant(condition.left))
        return False

    unbounded = set()
    for table in tree.find_all(exp.Table):
        columns = BOUNDS.get(table.name)
        if not columns:
            continue
        select = table.find_ancestor(exp.Select)
        while select is not None:
            where = select.args.get("where")
            if where is not None and bounds(where.this, columns):
                break
            # A wrapping query bounds the same rows through the names this one projects them as, unless
            # this one computes a window: BigQuery reads every row the window spans before the filter.
            if not isinstance(select.parent, exp.Subquery) or select.find(exp.Window):
                select = None
                break
            columns = {projection.alias_or_name for projection in select.expressions
                       if not isinstance(projection, exp.Star) and any(
                           column.name in columns for column in projection.find_all(exp.Column))} | (
                columns if any(isinstance(projection, exp.Star) for projection in select.expressions) else set())
            select = select.parent.find_ancestor(exp.Select)
        if select is None:
            unbounded.add(table.name)
    return unbounded
