# /// script
# requires-python = ">=3.10"
# dependencies = ["duckdb==1.4.3", "sqlglot==28.10.1"]
# ///
"""Run the commerce sections' SQL, exactly as src/features/commerce/bigquery.ts emits it, over small
offline fixtures: GoogleSQL transpiled by sqlglot and executed on DuckDB. No warehouse is read.

Run: uv run --script tests/test_commerce_sql.py (needs node_modules; `pnpm check` runs it when uv is installed).
"""
import json
import os
import subprocess
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import duckdb
from sqlglot import exp, parse_one

ROOT = Path(__file__).resolve().parents[1]
# Fixed "now": 10:00 in New York on Dec 1, so the store's today is 2026-12-01.
NOW = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)
TODAY = date(2026, 12, 1)
PERIOD = {"from": date(2026, 11, 1), "to": date(2026, 11, 30)}


def emit_statements():
    """The app's own statements, captured through the fake BigQuery by a vitest test."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "statements.json"
        subprocess.run(
            ["node", "node_modules/vitest/vitest.mjs", "run", "--project", "node",
             "tests/unit/commerce-sql-statements.test.ts"],
            cwd=ROOT, check=True, stdout=subprocess.DEVNULL,
            env={**os.environ, "SM_COMMERCE_SQL_OUT": str(out)},
        )
        return json.loads(out.read_text())


STATEMENTS = emit_statements()

# Every column the sections read, per relation; tests insert only the columns a case needs.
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
        purchase_sm_order_key VARCHAR, sm_event_name VARCHAR, days_to_conversion STRUCT(marketing_channel BIGINT),
        linear_conversion_impact STRUCT(marketing_channel DOUBLE), purchase_local_datetime TIMESTAMP, dimension_value STRUCT(marketing_channel VARCHAR),
        first_touch_conversion_impact STRUCT(marketing_channel BIGINT),
        last_touch_conversion_impact STRUCT(marketing_channel BIGINT), source_system VARCHAR,
        sm_is_purchase_attributable_by STRUCT(marketing_channels BOOLEAN, ads BOOLEAN, campaigns BOOLEAN, ad_groups BOOLEAN, landing_pages BOOLEAN, email_sms BOOLEAN),
        is_valid_touch STRUCT(marketing_channel_all BOOLEAN),
        attribution_metadata STRUCT(event_utm_source VARCHAR, event_utm_medium VARCHAR, event_referrer_domain VARCHAR),
        purchase_order_revenue DECIMAL(18,2), unique_dimension_value_count STRUCT(marketing_channels BIGINT),
        first_touch_revenue_impact STRUCT(marketing_channel DOUBLE), linear_revenue_impact STRUCT(marketing_channel DOUBLE),
        last_touch_revenue_impact STRUCT(marketing_channel DOUBLE)""",
}
SECONDS = {"SECOND": 1, "MINUTE": 60, "HOUR": 3600}
# Values for the worklist filters a filtered statement binds, unless a test names its own.
FILTER_DEFAULTS = dict(status="none", age_from=0, age_below=0, search="none", priority="none", team="none",
                       channel="none", location="none", sku="none", min_values=1, include_renewals=False,
                       compare=False, compare_b=False, start_date=PERIOD["from"], end_date=PERIOD["to"],
                       baseline_from=PERIOD["from"], baseline_to=PERIOD["to"], second_from=PERIOD["from"], second_to=PERIOD["to"],
                       subscription="all", purchase="all", cart="all", response="all", survey="", referrer="", landing="",
                       none="all", direct="all", unset="all", reason="unmatched_tags")


def duckdb_sql(key, params):
    tree = parse_one(STATEMENTS[key]["query"], read="bigquery")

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
        if isinstance(node, exp.WeekStart) and node.this.name == "MONDAY":
            return exp.var("WEEK")
        return node

    return tree.transform(bind).transform(syntax).sql("duckdb")


class CommerceSql(unittest.TestCase):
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
        result = self.db.execute(duckdb_sql(key, values))
        return [dict(zip([column[0] for column in result.description], row)) for row in result.fetchall()]

    def test_mta_preserves_one_order_scope_and_separates_missing_credit(self):
        when = "2026-11-04 07:00:00"
        for key in ["same", "changed", "conflict", "renewal", "offline", "untagged", "no-journey"]:
            self.insert("obt_orders", [dict(sm_order_key=key, order_processed_at_local_datetime=when,
                is_order_sm_valid=True, sm_channel="retail" if key == "offline" else "online_dtc",
                sm_valid_order_index=2, is_recurring_subscription_order=key == "renewal",
                is_first_subscription_order=key == "same", order_net_revenue=110,
                sm_utm_source_medium="(direct) / (none)" if key == "same" else "meta / paid",
                sm_utm_campaign="(not set)" if key == "same" else "summer")])
            if key == "no-journey":
                continue
            for event in ["purchase", "visit"]:
                self.insert("obt_purchase_journeys_with_mta_models", [dict(purchase_sm_order_key=key,
                    purchase_local_datetime=when, sm_event_name=event, purchase_order_revenue=110,
                    dimension_value={"marketing_channel": "(other)" if key == "untagged" else "meta"},
                    attribution_metadata={"event_utm_source": "(not set)"},
                    unique_dimension_value_count={"marketing_channels": 1},
                    sm_is_purchase_attributable_by={"marketing_channels": key != "untagged"},
                    last_touch_conversion_impact={"marketing_channel": int(event == "visit" and key != "untagged")})])
            for channel in (["sms", "meta"] if key == "conflict" else ["sms" if key == "changed" else "meta"]):
                self.insert("fct_order_attribution_signals", [dict(sm_order_key=key, order_processed_at=when,
                    sm_utm_final_source_priority=1, sm_marketing_channel=channel)])
        totals = {r["bucket"]: r["orders"] for r in self.query("mta_compare")}
        self.assertEqual(totals, {"same": 1, "different": 1, "missing": 1, "uncredited": 2})
        for filters, orders, credited in [({}, 5, 3), ({"include_renewals": True}, 6, 4),
                                           ({"direct": "exclude", "unset": "exclude"}, 4, 2)]:
            total = next(r for r in self.query("mta_health", **filters) if r["kind"] == "total")
            self.assertEqual((total["orders"], total["creditable"]), (orders, credited))
            self.assertEqual(self.query("mta_depth", **filters)[0]["purchases"], credited)
            groups = {r["bucket"]: r["orders"] for r in self.query("mta_compare", **filters)}
            self.assertEqual(sum(groups.values()), orders)
            self.assertEqual(groups["uncredited"], orders - credited)
        self.assertEqual(self.query("mta_depth", purchase="repeat", subscription="first")[0]["purchases"], 1)
        self.assertEqual(self.query("mta_examples", reason="untagged")[0]["order_key"], "untagged")
        self.assertEqual(self.query("mta_examples", reason="not_tracked")[0]["order_key"], "no-journey")
        self.db.execute("""
            UPDATE sm_experimental.obt_purchase_journeys_with_mta_models
            SET attribution_metadata = struct_pack(event_utm_source := ' Partner ', event_utm_medium := 'Social', event_referrer_domain := NULL)
            WHERE purchase_sm_order_key = 'untagged' AND sm_event_name = 'visit'
        """)
        example = self.query("mta_examples", reason="unmatched_tags")[0]
        self.assertEqual((example["visit"], example["pair"]), ("partner / social", "meta / paid"))

    def test_mta_bounds_examples_after_counting_all_filtered_orders(self):
        self.insert("obt_orders", [dict(sm_order_key=str(i), order_processed_at_local_datetime="2026-11-04 07:00:00",
            is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=10, sm_valid_order_index=2,
            sm_order_type="Subscription & One-time", is_recurring_subscription_order=True,
            sm_utm_source_medium=" (Direct) / (NONE) ", sm_utm_campaign=" (Not Set) ",
            sm_zero_party_attribution_source="Podcast", sm_order_referrer_domain="example.org",
            sm_order_landing_page="/Shop") for i in range(30)])
        filters = dict(include_renewals=True, purchase="repeat", subscription="recurring", cart="mixed",
                       response="present", survey="pod", referrer="EXAMPLE", landing="shop", direct="only", unset="only")
        rows = self.query("mta_compare", **filters)
        self.assertEqual(len(rows), 25)
        self.assertEqual({(r["orders"], r["amount"]) for r in rows}, {(30, 300)})
        self.assertEqual(len(self.query("mta_examples", reason="not_tracked", **filters)), 25)
        for key, value in [("response", "missing"), ("subscription", "once"), ("none", "only"),
                           ("survey", "unknown"), ("referrer", "google"), ("landing", "home")]:
            self.assertEqual(self.query("mta_compare", **{**filters, key: value}), [], key)

    def test_mta_compare_does_not_choose_an_arbitrary_last_touch_or_count_other_stores(self):
        when = "2026-11-04 07:00:00"
        self.insert("obt_orders", [dict(sm_order_key="a1", order_processed_at_local_datetime=when,
            is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=110)])
        def touch(channel, store="a"):
            return dict(purchase_sm_order_key="a1", sm_store_id=store, purchase_local_datetime=when,
                        sm_event_name="visit" if channel else "purchase",
                        dimension_value={"marketing_channel": channel},
                        sm_is_purchase_attributable_by={"marketing_channels": True},
                        last_touch_conversion_impact={"marketing_channel": int(bool(channel))})
        self.insert("obt_purchase_journeys_with_mta_models", [touch(None), touch("meta"), touch("search", "b")])
        self.insert("fct_order_attribution_signals", [dict(sm_store_id=s, sm_order_key="a1", order_processed_at=when,
            sm_utm_final_source_priority=1, sm_marketing_channel=c) for s, c in [("a", "meta"), ("b", "search")]])
        self.assertEqual(self.query("mta_compare")[0]["bucket"], "same")
        self.insert("obt_purchase_journeys_with_mta_models", [touch("search")])
        row, = self.query("mta_compare")
        self.assertEqual((row["bucket"], row["last_channel"], row["orders"]), ("uncredited", None, 1))

    def test_every_section_executes(self):
        for key in STATEMENTS:
            with self.subTest(key):
                rows = self.query(key)
                if key == "mta_health":
                    # GROUPING SETS includes the grand total even with no orders.
                    total, = rows
                    self.assertEqual(total["kind"], "total")
                    self.assertFalse(total["orders"])
                    self.assertIsNone(total["revenue"])
                else:
                    self.assertEqual(rows, [])

    def test_subscription_list_uses_the_same_reporting_day_as_signup_cohorts(self):
        # The first two timestamps are Nov 1 in New York. The subscription calendar is Pacific.
        self.insert("obt_subscriptions", [
            dict(subscription_id="before", subscription_created_at="2026-11-01 06:59:59Z",
                 subscription_created_date="2026-10-31"),
            dict(subscription_id="first", subscription_created_at="2026-11-01 07:00:00Z",
                 subscription_created_date="2026-11-01"),
            dict(subscription_id="last", subscription_created_at="2026-11-02 07:59:59Z",
                 subscription_created_date="2026-11-01"),
            dict(sm_store_id="b", subscription_id="other", subscription_created_at="2026-11-01 08:00:00Z",
                 subscription_created_date="2026-11-01"),
        ])
        rows = self.query("subscription-list", to=PERIOD["from"])
        self.assertEqual([row["subscription_id"] for row in rows], ["last", "first"])

    def test_subscriptions_only_use_the_previous_store_day_as_opening(self):
        start = PERIOD["from"]
        def balance(offset, active, starts=0, store="a"):
            return dict(sm_store_id=store, date=start + timedelta(days=offset), subscriptions_active=active,
                        subscriptions_new=starts, subscriptions_cancelled=0, subscriptions_cancelled_passive=0)

        self.insert("rpt_subscriptions_performance_daily", [
            balance(-1, 100, starts=10), balance(0, 90), balance(1, 92, starts=2),
            balance(2, 40, store="b"), balance(3, 93, starts=1),
        ])
        rows = self.query("subscriptions")
        self.assertEqual([(r["active"], r["opening_active"], r["starts"]) for r in rows],
                         [(93, None, 1), (92, 90, 2), (90, 100, 0)])

    def test_spam_is_never_support_work(self):
        tickets = [
            dict(sm_ticket_key="open", ticket_status="open", is_ticket_spam=False, ticket_created_at=NOW - timedelta(hours=30)),
            dict(sm_ticket_key="open spam", ticket_status="open", is_ticket_spam=True, ticket_created_at=NOW - timedelta(hours=5)),
            dict(sm_ticket_key="open unflagged", ticket_status="Open", is_ticket_spam=None, ticket_created_at=NOW - timedelta(hours=200)),
            dict(sm_ticket_key="arrival", ticket_status="pending", is_ticket_spam=False, is_ticket_from_agent=False,
                 ticket_created_at=datetime(2026, 11, 10, 15, tzinfo=timezone.utc),
                 ticket_created_at_local_datetime=datetime(2026, 11, 10, 10)),
            dict(sm_ticket_key="arrival spam", ticket_status="pending", is_ticket_spam=True, is_ticket_from_agent=False,
                 ticket_created_at=datetime(2026, 11, 10, 15, tzinfo=timezone.utc),
                 ticket_created_at_local_datetime=datetime(2026, 11, 10, 10)),
            dict(sm_ticket_key="closed spam", ticket_status="closed", is_ticket_spam=True,
                 ticket_created_at=datetime(2026, 11, 10, 14, tzinfo=timezone.utc),
                 ticket_closed_at=datetime(2026, 11, 10, 15, tzinfo=timezone.utc),
                 ticket_closed_at_local_datetime=datetime(2026, 11, 10, 10)),
        ]
        self.insert("obt_customer_support_tickets", [dict(ticket, ticket_id=ticket["sm_ticket_key"]) for ticket in tickets])
        self.insert("obt_customer_support_ticket_messages", [dict(sm_ticket_key="closed spam", is_message_from_agent=True,
                    is_message_public=True, message_sent_at=datetime(2026, 11, 10, 14, 30, tzinfo=timezone.utc))])
        self.assertEqual([(r["age_band"], r["queue_records"], r["backlog_total"]) for r in self.query("service-age")],
                         [("1–2 days", 1, 2), ("7–30 days", 1, 2)])
        self.assertEqual([r["ticket_id"] for r in self.query("customer-service")], ["open unflagged", "open"])
        self.assertEqual([(r["day"], r["tickets_received"]) for r in self.query("ticket-arrivals")], [(date(2026, 11, 10), 1)])
        self.assertEqual([(r["channel"], r["opened_count"]) for r in self.query("first-reply")], [("Unknown", 1)])
        self.assertEqual(self.query("closed-tickets"), [])
        self.assertEqual(self.query("service-quality"), [])

    def test_only_undated_closures_preserve_the_gap_count(self):
        self.insert("obt_customer_support_tickets", [dict(sm_ticket_key="undated", ticket_status="closed",
                    ticket_created_at=datetime(2026, 11, 10, 5, tzinfo=timezone.utc),
                    ticket_created_at_local_datetime=datetime(2026, 11, 10))])
        for key in ("closed-tickets", "service-quality"):
            row, = self.query(key)
            self.assertEqual((row["closed_count"], row["closed_without_close_time"]), (0, 1))

    def test_ticket_creation_bounds_keep_every_local_day_of_the_range(self):
        # The partition bound reads a day either side of the range, so local dates at its edges still count.
        def ticket(key, created_utc):
            return dict(sm_ticket_key=key, ticket_status="open", is_ticket_from_agent=False, ticket_created_at=created_utc,
                        ticket_created_at_local_datetime=(created_utc - timedelta(hours=5)).replace(tzinfo=None))
        self.insert("obt_customer_support_tickets", [
            ticket("first local day", datetime(2026, 11, 1, 5, tzinfo=timezone.utc)),
            ticket("last local day", datetime(2026, 12, 1, 3, tzinfo=timezone.utc)),
            ticket("day before", datetime(2026, 11, 1, 2, tzinfo=timezone.utc)),
            ticket("day after", datetime(2026, 12, 1, 6, tzinfo=timezone.utc)),
        ])
        self.assertEqual([(r["day"], r["tickets_received"]) for r in self.query("ticket-arrivals")],
                         [(date(2026, 11, 30), 1), (date(2026, 11, 1), 1)])
        self.assertEqual([r["opened_count"] for r in self.query("first-reply")], [2])

    def test_shipping_medians_count_waiting_orders_at_their_wait_so_far(self):
        def order(key, created, fulfilled=None, status="fulfilled", in_transit=None, delivered=None, store="a", units=None):
            return dict(sm_store_id=store, order_id=key, order_created_at=created, first_fulfilled_at=fulfilled,
                        order_fulfillment_status=status, first_in_transit_at=in_transit, first_delivered_at=delivered,
                        fulfillable_quantity=units)
        def at(day, hour=15):
            return datetime(2026, 11, day, hour, tzinfo=timezone.utc)
        hours = lambda start, n: start + timedelta(hours=n)
        self.insert("rpt_shopify_order_fulfillment", [
            # Week of Nov 2. Orders still in the fulfillment queue count at their wait so far (621 h).
            order("10 h", at(3), hours(at(3), 10), in_transit=at(4), delivered=at(6)),
            order("20 h", at(3), hours(at(3), 20), in_transit=at(4), delivered=at(7)),
            order("30 h, still in transit", at(3), hours(at(3), 30), in_transit=at(4)),
            order("waiting", at(4), status="unfulfilled", units=2),
            order("waiting, units unknown", at(4), status="unfulfilled"),
            # Not in the queue: nothing is left to ship, so it never ships and has no duration.
            order("nothing left to ship", at(4), status="unfulfilled", units=0),
            order("also nothing left to ship", at(4), status="partial", units=0),
            order("fulfilled, time unknown", at(4)),
            order("shipped before created", at(4), at(4, 14), in_transit=at(5), delivered=at(5, 10)),
            # Week of Nov 23. Two orders have waited 24 h so far, so the median is at least 24 h.
            order("10 h, delivered in 12 h", at(24), hours(at(24), 10), in_transit=at(25), delivered=at(26, 3)),
            order("30 h, delivered in 50 h", at(24), hours(at(24), 30), in_transit=at(26), delivered=at(28, 17)),
            order("96 h, in transit 24 h", at(24), hours(at(24), 96), status="partial", in_transit=at(29, 12)),
            order("waiting 24 h", at(29, 12), status="unfulfilled", units=1),
            order("also waiting 24 h", at(29, 12), status="partial", units=1),
            # Created the day before the range, it holds the store's latest time (Nov 30 12:00), which the ages run to.
            order("before the range", datetime(2026, 10, 31, 15, tzinfo=timezone.utc), datetime(2026, 11, 1, tzinfo=timezone.utc),
                  in_transit=datetime(2026, 11, 1, 2, tzinfo=timezone.utc), delivered=at(30, 12)),
            # Created earlier still, it is not read, so its later delivery never moves the time the ages run to.
            order("older", datetime(2026, 10, 20, 15, tzinfo=timezone.utc), datetime(2026, 10, 21, tzinfo=timezone.utc),
                  in_transit=datetime(2026, 10, 22, tzinfo=timezone.utc), delivered=at(30, 23)),
            # Another store's later data never ages this store's orders.
            order("other store", at(3), at(4), in_transit=at(4), delivered=datetime(2026, 12, 5, tzinfo=timezone.utc), store="b"),
        ])
        # Counting the orders with nothing left to ship as waiting would move Nov 2's median to 621 h.
        self.assertEqual(self.query("shipping-speed"), [
            {"created_week": date(2026, 11, 23), "eligible_orders": 5, "observed_ships": 3, "fulfill_hours": 24.0,
             "observed_deliveries": 2, "transit_hours": 24.0, "shipped_within_target_pct": 66.7},
            {"created_week": date(2026, 11, 2), "eligible_orders": 9, "observed_ships": 3, "fulfill_hours": 30.0,
             "observed_deliveries": 2, "transit_hours": 72.0, "shipped_within_target_pct": 60.0},
        ])

    def test_first_reply_median_counts_waiting_tickets_at_their_wait_so_far(self):
        def ticket(key, created, channel, status="open", store="a", **extra):
            return dict(sm_store_id=store, sm_ticket_key=key, source_system="gorgias", ticket_communication_channel=channel,
                        ticket_status=status, is_ticket_from_agent=False, ticket_created_at=created,
                        ticket_created_at_local_datetime=(created - timedelta(hours=5)).replace(tzinfo=None), **extra)
        def at(day, hour=15):
            return datetime(2026, 11, day, hour, tzinfo=timezone.utc)
        self.insert("obt_customer_support_tickets", [
            # Email: two tickets still wait (444 h so far), above the replies' median.
            ticket("2 h", at(10), "email", "closed", ticket_updated_at=datetime(2026, 12, 1, 3, tzinfo=timezone.utc)),
            ticket("4 h", at(10), "email", "closed"),
            ticket("6 h", at(10), "email"),
            ticket("closed without a reply", at(10), "email", "Closed", ticket_closed_at=at(10, 20)),
            ticket("waiting", at(12), "email"),
            ticket("also waiting", at(12), "email", "pending"),
            # Chat: a ticket from the last day has waited 12 h so far. The median still shows, as at least 12 h,
            # where leaving the ticket out would make it 1 h and waiting for it would leave it blank.
            ticket("1 h", at(29), "chat"),
            ticket("30 h", at(29), "chat"),
            ticket("waiting 12 h", at(30), "chat"),
            ticket("other store", at(10), "email", store="b", ticket_updated_at=datetime(2026, 12, 10, tzinfo=timezone.utc)),
            # A timestamp after now is bad data: it never moves the time the waits run to (chat would read 30 h).
            ticket("dated in the future", at(10), "email", "closed", ticket_updated_at=datetime(2099, 1, 1, tzinfo=timezone.utc)),
        ])
        replies = [("2 h", at(10, 17)), ("4 h", at(10, 19)), ("6 h", at(10, 21)), ("1 h", at(29, 16)), ("30 h", at(30, 21))]
        self.insert("obt_customer_support_ticket_messages", [
            dict(sm_ticket_key=key, is_message_from_agent=True, is_message_public=True, message_sent_at=sent) for key, sent in replies])
        self.assertEqual(self.query("first-reply"), [
            {"source_system": "gorgias", "channel": "email", "opened_count": 7, "replied_count": 3, "first_reply_hours": 6.0,
             "replied_within_target_pct": 60.0},
            # Within 24 h: the 1 h reply of the 1 h and 30 h ones. The ticket created 12 h ago is not due yet.
            {"source_system": "gorgias", "channel": "chat", "opened_count": 3, "replied_count": 2, "first_reply_hours": 12.0,
             "replied_within_target_pct": 50.0},
        ])

    def test_share_within_target_counts_only_records_whose_target_has_passed(self):
        def order(key, created, fulfilled=None, status="fulfilled"):
            return dict(order_id=key, order_created_at=created, first_fulfilled_at=fulfilled, order_fulfillment_status=status,
                        fulfillable_quantity=None if fulfilled else 1)
        def at(day, hour=15):
            return datetime(2026, 11, day, hour, tzinfo=timezone.utc)
        hours = lambda start, n: start + timedelta(hours=n)
        # The newest order sets the cutoff, Nov 30 15:00, so orders created by Nov 28 15:00 are due.
        self.insert("rpt_shopify_order_fulfillment", [
            order("47 h", at(24), hours(at(24), 47)),
            order("49 h", at(24), hours(at(24), 49)),
            order("waiting 5 days", at(25), status="unfulfilled"),
            # Waiting exactly 48 h is late: it has not shipped, whatever its age so far.
            order("waiting exactly 48 h", at(28), status="unfulfilled"),
            # Not due: counting this fast shipment without its slower neighbours would read 40%.
            order("1 h, created a day ago", at(29), hours(at(29), 1)),
            order("waiting, newest", at(30), status="unfulfilled"),
        ])
        self.assertEqual([(r["created_week"], r["shipped_within_target_pct"]) for r in self.query("shipping-speed")],
                         [(date(2026, 11, 30), None), (date(2026, 11, 23), 25.0)])

    def test_target_shares_use_exact_timestamps(self):
        opened = datetime(2026, 11, 10, 15, tzinfo=timezone.utc)
        for key, late in [("on time", 0), ("late", 1)]:
            self.insert("rpt_shopify_order_fulfillment", [
                dict(order_id=key, order_created_at=opened, order_fulfillment_status="fulfilled",
                     first_fulfilled_at=opened + timedelta(hours=48, seconds=30 * late))])
            self.insert("obt_customer_support_tickets", [
                dict(sm_ticket_key=key, source_system="gorgias", ticket_created_at=opened, is_ticket_from_agent=False,
                     ticket_created_at_local_datetime=opened.replace(tzinfo=None), ticket_updated_at=opened + timedelta(days=2))])
            self.insert("obt_customer_support_ticket_messages", [
                dict(sm_ticket_key=key, is_message_from_agent=True, is_message_public=True,
                     message_sent_at=opened + timedelta(hours=24, milliseconds=500 * late))])
        self.assertEqual(self.query("shipping-speed")[0]["shipped_within_target_pct"], 50.0)
        self.assertEqual(self.query("first-reply")[0]["replied_within_target_pct"], 50.0)

    def test_running_ages_skip_future_times_column_by_column_and_never_go_negative(self):
        def at(day, hour=15):
            return datetime(2026, 11, day, hour, tzinfo=timezone.utc)
        future = datetime(2099, 1, 1, tzinfo=timezone.utc)
        # The store's newest ticket still waits, with an update dated in the future: its creation still sets the
        # cutoff, so its wait so far is 0 h, not negative.
        self.insert("obt_customer_support_tickets", [
            dict(sm_ticket_key=key, source_system="gorgias", ticket_communication_channel=channel, ticket_status="open",
                 is_ticket_from_agent=False, ticket_created_at=created,
                 ticket_created_at_local_datetime=(created - timedelta(hours=5)).replace(tzinfo=None), **extra)
            for key, channel, created, extra in [("older", "email", at(10), {}),
                                                 ("newest", "sms", at(30), {"ticket_updated_at": future})]])
        self.assertEqual([(r["channel"], r["first_reply_hours"]) for r in self.query("first-reply")],
                         [("email", 480.0), ("sms", 0.0)])
        # A dispatch dated in the future has not started: the order's transit has no duration yet.
        self.insert("rpt_shopify_order_fulfillment", [
            dict(order_id="shipped", order_created_at=at(30), first_fulfilled_at=at(30, 16), order_fulfillment_status="fulfilled",
                 first_in_transit_at=future)])
        [week] = self.query("shipping-speed")
        self.assertEqual((week["created_week"], week["fulfill_hours"], week["transit_hours"]), (date(2026, 11, 30), 1.0, None))

    def test_closed_tickets_and_agent_handled_resolution(self):
        def ticket(key, status, created, closed=None, **extra):
            created = datetime(2026, 11, 10, *created, tzinfo=timezone.utc) if isinstance(created, tuple) else created
            closed = datetime(2026, 11, 10, *closed, tzinfo=timezone.utc) if isinstance(closed, tuple) else closed
            return dict(sm_ticket_key=key, ticket_status=status, source_system="gorgias", ticket_assignee_team_name="Care",
                        ticket_communication_channel="email", ticket_created_at=created,
                        ticket_created_at_local_datetime=created.replace(tzinfo=None) if created else None,
                        ticket_closed_at=closed, ticket_closed_at_local_datetime=closed.replace(tzinfo=None) if closed else None,
                        **extra)
        self.insert("obt_customer_support_tickets", [
            ticket("day", "closed", datetime(2026, 11, 9, 10, tzinfo=timezone.utc), (10,), ticket_csat_score=5),  # 24 h
            ticket("two hours", "closed", (8,), (10,), is_ticket_one_touch=True, ticket_csat_score=4),
            ticket("auto close", "closed", (9,), (9, 1), is_ticket_one_touch=True),  # no agent message
            ticket("private note", "closed", (9,), (13,)),  # agent message is not public
            ticket("closed before created", "Closed", (9,), (8,)),
            ticket("six hours", "closed", (5,), (11,)),
            ticket("open with close time", "open", (5,), (11,)),
            ticket("snoozed with close time", "snoozed", (5,), (11,)),
            ticket("spam", "closed", (5,), (11,), is_ticket_spam=True),
            ticket("no close time", "closed", datetime(2026, 11, 12, 9, tzinfo=timezone.utc)),
            ticket("no close time, earlier", "closed", datetime(2026, 10, 15, 9, tzinfo=timezone.utc)),
            ticket("no close time, spam", "closed", datetime(2026, 11, 12, 9, tzinfo=timezone.utc), is_ticket_spam=True),
        ])
        # Boundary replies count once. Pre-creation and post-close messages alone do not qualify.
        replies = [("day", 4), ("two hours", 8), ("two hours", 10), ("closed before created", 4),
                   ("six hours", 11), ("auto close", 8), ("auto close", 10), ("spam", 7)]
        self.insert("obt_customer_support_ticket_messages", [
            *[dict(sm_ticket_key=key, is_message_from_agent=True, is_message_public=True,
                   message_sent_at=datetime(2026, 11, 10, hour, tzinfo=timezone.utc)) for key, hour in replies],
            dict(sm_ticket_key="private note", is_message_from_agent=True, is_message_public=False,
                 message_sent_at=datetime(2026, 11, 10, 10, tzinfo=timezone.utc)),
            dict(sm_ticket_key="auto close", is_message_from_agent=False, is_message_public=True,
                 message_sent_at=datetime(2026, 11, 10, 9, tzinfo=timezone.utc)),
        ])
        self.assertEqual(self.query("closed-tickets"), [
            {"day": date(2026, 11, 10), "closed_count": 6, "closed_without_close_time": 1}])
        [team] = self.query("service-quality")
        self.assertEqual(team, {
            "source_system": "gorgias", "team": "Care", "channel": "email", "closed_count": 6,
            "agent_handled": 3, "resolution_hours": 6.0, "single_message_pct": 33.3, "csat": 4.5, "responses": 2,
            "csat_response_rate": 33.3, "closed_without_close_time": 1})

    def test_queue_age_bands_and_shopify_sync_time(self):
        # rpt_shopify_order_fulfillment already leaves out orders Shopify archived (Reporting R-F1), and gives
        # every record of a store the store's latest order sync.
        synced = datetime(2026, 12, 1, 14, 40, tzinfo=timezone.utc)
        ages = [1, 30, 50, 100, 200, 1000, 3000, -2]
        self.insert("rpt_shopify_order_fulfillment", [
            *[dict(order_id=str(age), order_name=f"#{age}", order_fulfillment_status="unfulfilled", fulfillable_quantity=1,
                   order_created_at=NOW - timedelta(hours=age), orders_synced_at=synced) for age in ages],
            dict(order_id="no units", order_fulfillment_status="partial", fulfillable_quantity=0, order_created_at=NOW,
                 orders_synced_at=synced),
            dict(order_id="fulfilled", order_fulfillment_status="fulfilled", fulfillable_quantity=0,
                 order_created_at=NOW, orders_synced_at=synced),
        ])
        bands = self.query("fulfillment-age")
        self.assertEqual(bands[0]["known_units"], sum(r["fulfillable_quantity"] or 0 for r in self.query("fulfillment")))
        self.assertEqual([(b["age_band"], b["queue_records"]) for b in bands], [
            ("Under 1 day", 1), ("1–2 days", 1), ("2–3 days", 1), ("3–7 days", 1), ("7–30 days", 1),
            ("30–90 days", 1), ("90+ days", 1), ("Age unknown", 1)])
        self.assertEqual({(b["backlog_total"], b["synced_utc"]) for b in bands}, {(8, "2026-12-01 14:40:00+00")})
        queue = self.query("fulfillment")
        self.assertEqual([r["order_reference"] for r in queue], ["#3000", "#1000", "#200", "#100", "#50", "#30", "#1", "#-2"])
        self.assertEqual({r["matching_records"] for r in queue}, {8})
        # The worklist's age filter uses the chart's bands, so a band's count is the list it filters to.
        self.assertEqual([r["order_reference"] for r in self.query("fulfillment|oldest-band", age_from=2160)], ["#3000"])
        self.assertEqual([r["order_reference"] for r in self.query("fulfillment|age-unknown")], ["#-2"])
        self.assertEqual({r["synced_utc"] for r in queue}, {"2026-12-01 14:40:00+00"})

    def test_billing_queue_lists_each_state_with_totals_before_its_limit(self):
        def charge(key, **values):
            return {"charge_id": key, "reporting_timezone": "America/New_York", "charge_currency_code": "USD", **values}
        failed = [charge(f"f{n:02}", is_failed=True, charge_status="error", charge_amount=Decimal("10"),
                         charge_scheduled_date=date(2026, 11, 21) + timedelta(days=n // 5)) for n in range(50)]
        failed += [
            charge("cad", is_failed=True, charge_currency_code="CAD", charge_amount=Decimal("7.5"), charge_scheduled_date=date(2026, 11, 5)),
            charge("boundary", is_failed=True, charge_amount=Decimal("1"), charge_scheduled_date=date(2026, 11, 2)),
            charge("retry ahead", is_failed=True, charge_amount=Decimal("20"), charge_scheduled_date=date(2025, 6, 1),
                   charge_retry_at=datetime(2026, 12, 3, tzinfo=timezone.utc)),
            charge("stale", is_failed=True, charge_amount=Decimal("99"), charge_scheduled_date=date(2026, 11, 1)),
            charge("retry passed", is_failed=True, charge_amount=Decimal("99"), charge_scheduled_date=date(2025, 6, 1),
                   charge_retry_at=datetime(2026, 11, 30, tzinfo=timezone.utc)),
        ]
        scheduled = [charge(f"s{n:02}", is_failed=False, charge_status="queued", charge_currency_code="EUR",
                            charge_amount=Decimal("5"), charge_scheduled_date=TODAY + timedelta(days=n // 2)) for n in range(52)]
        scheduled += [
            charge("last day", is_failed=False, charge_status="QUEUED", charge_amount=Decimal("3"), charge_scheduled_date=TODAY + timedelta(days=29)),
            charge("too late", is_failed=False, charge_status="queued", charge_amount=Decimal("99"), charge_scheduled_date=TODAY + timedelta(days=30)),
            charge("yesterday", is_failed=False, charge_status="queued", charge_amount=Decimal("99"), charge_scheduled_date=TODAY - timedelta(days=1)),
            charge("paid", is_failed=False, charge_status="success", charge_amount=Decimal("99"), charge_scheduled_date=TODAY + timedelta(days=1)),
        ]
        self.insert("obt_subscription_charges", failed + scheduled)
        rows = self.query("billing-queue")
        listed = {state: [r for r in rows if r["billing_state"] == state] for state in ("Failed", "Scheduled")}
        self.assertEqual([len(listed["Failed"]), len(listed["Scheduled"])], [50, 50])
        self.assertEqual([r["billing_state"] for r in rows], ["Failed"] * 50 + ["Scheduled"] * 50)
        self.assertEqual(listed["Failed"][0]["due"], date(2026, 11, 30))  # newest first
        self.assertEqual({r["charge"][0] for r in listed["Failed"]}, {"f"})
        self.assertEqual(listed["Scheduled"][0]["due"], TODAY)  # soonest first
        self.assertEqual({r["charge"][0] for r in listed["Scheduled"]}, {"s"})

        def totals(state):
            first = listed[state][0]
            amounts = dict(part.split(":") for part in first["state_amounts"].split(";"))
            return first["state_charges"], {code: Decimal(amount) for code, amount in amounts.items()}
        self.assertEqual(totals("Failed"), (53, {"CAD": Decimal("7.5"), "USD": Decimal("521")}))
        self.assertEqual(totals("Scheduled"), (53, {"EUR": Decimal("260"), "USD": Decimal("3")}))

    def test_days_of_cover_counts_sales_through_the_stock_sources(self):
        def position(variant, source, units, eligible, **extra):
            return dict(sm_product_variant_key=variant, source_system=source, inventory_quantity_available=units,
                        inventory_location_type="warehouse" if source == "shopify" else "marketplace_virtual",
                        is_inventory_default_total_eligible=eligible, is_inventory_quantity_eligible=True, **extra)
        self.insert("obt_inventory_positions", [
            position("v1", "shopify", 56, True, product_title="A", product_variant_title="Natural", sku="SKU-1", inventory_snapshot_at=NOW-timedelta(days=30)),
            position("v1", "amazon", 99, False, product_title="A", product_variant_title="Natural"),
            position("v2", "shopify", 10, True, product_title="B", product_variant_title=" ", sku="SKU-2", inventory_snapshot_at=NOW-timedelta(days=28)),
            position("v3", "shopify", 5, True, product_title="C"),
        ])

        def sold(variant, source, units, day=date(2026, 11, 20), valid=True):
            return dict(sm_product_variant_key=variant, source_system=source, order_line_quantity=Decimal(units),
                        is_order_sm_valid=valid, order_processed_at_local_datetime=datetime.combine(day, datetime.min.time()))
        self.insert("obt_order_lines", [
            sold("v1", "shopify", 28), sold("v1", "amazon", 14), sold("v1", "tiktok_shop", 2),
            sold("v1", "shopify", 50, day=TODAY), sold("v1", "shopify", 50, day=date(2026, 11, 2)),
            sold("v1", "shopify", 50, valid=False), sold("v2", "amazon", 20),
        ])
        self.assertEqual([tuple(r.values()) for r in self.query("stock-cover")], [
            ("A", "Natural", 56, 28, 16, 56.0, "Before sales window"),
            ("B", "SKU-2", 10, 0, 20, None, "Since window start"),  # sold only through a source that holds none of this stock
            ("C", "v3", 5, 0, 0, None, "Date unknown"),
        ])
        totals, = self.query("inventory-totals")
        self.assertEqual((totals["older_positions"], totals["undated_positions"]), (1, 1))
        self.insert("dim_subscriptions", [
            dict(subscription_id=sid, platform="recharge", is_active=True, subscription_quantity=3,
                 subscription_next_charge_scheduled_date=TODAY + timedelta(days=2), reporting_timezone="America/New_York")
            for sid in ("s1", "s2", "s3")])
        self.insert("obt_subscriptions", [
            dict(subscription_id="s1", platform="recharge", sm_product_variant_key="v1", product_title="A", sku="SUB-1"),
            dict(subscription_id="s2", platform="recharge", sm_product_variant_key="v4", product_title="D", sku="SUB-4"),
        ])
        # A variant reads as its stock title, then its SKU; an unmatched subscription has no variant.
        self.assertEqual([(r["product"], r["variant"], r["available_units"]) for r in self.query("renewal-stock")], [
            ("Unmatched subscription product", None, None), ("D", "SUB-4", None), ("A", "Natural", 56)])
        self.assertEqual(self.query("renewal-stock")[-1]["stock_sku"], "SKU-1")

    def test_cohort_months_count_once_the_store_has_finished_them(self):
        # The store's Dec 1 can still be Nov 30 in a subscription calendar behind it, so November counts from Dec 2.
        self.insert("rpt_subscription_signup_cohort_retention", [
            dict(cohort_month=date(2026, 10, 1), months_since_signup=0, cohort_size=10, retained_subscribers=10),
            dict(cohort_month=date(2026, 10, 1), months_since_signup=1, cohort_size=10, retained_subscribers=6),
        ])
        for today, retained in ((TODAY, None), (TODAY + timedelta(days=1), 60.0)):
            [row] = self.query("subscriber-cohorts", today=today)
            self.assertEqual((row["signup_month"], row["people"], row["month_1"]), (date(2026, 10, 1), 10, retained))

    def test_first_renewal_is_a_later_day(self):
        def paid(subscriber, sequence, at):
            return dict(charge_id=f"{subscriber}-{at:%m%d%H}", subscriber_id=subscriber, charge_sequence=sequence,
                        is_settled_charge=True, charge_net_amount=Decimal("20"), charge_processed_at=at,
                        charge_process_date=at.date(), reporting_timezone="UTC")
        self.insert("obt_subscription_charges", [
            paid("same day", "checkout", datetime(2026, 1, 10, 9, tzinfo=timezone.utc)),
            paid("same day", "recurring", datetime(2026, 1, 10, 18, tzinfo=timezone.utc)),
            paid("next day", "checkout", datetime(2026, 1, 10, 9, tzinfo=timezone.utc)),
            paid("next day", "recurring", datetime(2026, 1, 11, 9, tzinfo=timezone.utc)),
            paid("too late", "checkout", datetime(2026, 1, 10, 9, tzinfo=timezone.utc)),
            paid("too late", "recurring", datetime(2026, 4, 11, 9, tzinfo=timezone.utc)),
        ])
        self.assertEqual(self.query("first-renewal"), [
            {"signup_month": date(2026, 1, 1), "eligible_people": 3, "renewed_people": 1, "renewal_pct": 33.3}])

    def test_online_paths_preserve_returns_and_missing_orders_without_multiplying_evidence(self):
        at = datetime(2026, 11, 5)
        self.insert("obt_orders", [dict(sm_order_key=k, sm_valid_order_index=1,
            is_order_sm_valid=k!="invalid", order_processed_at_local_datetime=at,
            sm_channel="amazon" if k=="market" else "online_dtc")
            for k in ("back", "missing", "market", "invalid", "partial")])
        self.insert("obt_purchase_journeys_with_mta_models", [
            dict(purchase_sm_order_key=k, sm_store_id="b" if k=="missing" else "a",
                 purchase_local_datetime=at, sm_event_name="purchase" if i==3 else "visit",
                 days_to_conversion={"marketing_channel": 9 if i==3 else None},
                 dimension_value={"marketing_channel": channel},
                 first_touch_conversion_impact={"marketing_channel": int(i==0)},
                 linear_conversion_impact={"marketing_channel": 0 if i==3 else 1/3},
                 last_touch_conversion_impact={"marketing_channel": int(i==2 and k!="partial")})
            for k in ("back", "missing", "market", "invalid", "partial")
            for i,channel in enumerate(("A","B","A",None))])
        self.insert("fct_order_attribution_signals", [
            dict(sm_order_key="back",order_processed_at=at.replace(tzinfo=timezone.utc),
                 evidence_type="zero_party_candidate",evidence_source="pps_response",attribution_signal_parsed="response") for _ in range(3)])
        rows = self.query("journeys")
        self.assertEqual(sum(r["orders"] for r in rows), 3)
        self.assertEqual({r["coverage"] for r in rows},{"No linked journey","Incomplete credit","Comparable"})
        valid = {r["channel"]:r for r in rows if r["coverage"]=="Comparable"}
        self.assertEqual(valid["A"]["example_key"],"back")
        self.assertTrue(valid["A"]["example_time"].startswith("2026-11-05T"))
        self.assertEqual(valid["A"]["return_paths"],1)
        self.assertEqual(valid["B"]["assists"],1)
        self.assertAlmostEqual(valid["A"]["linear_credit"],2/3)
        for key in ("first_credit","last_credit","linear_credit","orders","slow","surveys"):
            self.assertAlmostEqual(sum(r[key] for r in valid.values()),1)

    def test_remainder_bucket_adds_up_channels_past_the_limit(self):
        orders = [f"o{n:02}" for n in range(97)]
        self.insert("obt_orders", [dict(sm_order_key=key, is_order_sm_valid=True,
                                        order_processed_at_local_datetime=datetime(2026, 11, 1, 0, 30)) for key in orders + ["far signal"]])
        # The order's UTC time is within a day of its local date; a signal far outside that window is not read.
        self.insert("fct_order_attribution_signals", [
            *[dict(sm_order_key=key, sm_utm_final_source_priority=1, sm_marketing_channel=f"Channel {n:02}",
                   order_processed_at=datetime(2026, 11, 1, 5, 30, tzinfo=timezone.utc)) for n, key in enumerate(orders)],
            dict(sm_order_key="far signal", sm_utm_final_source_priority=1, sm_marketing_channel="Channel 00",
                 order_processed_at=datetime(2026, 10, 20, tzinfo=timezone.utc)),
        ])
        rows = self.query("attribution")
        self.assertEqual(rows[-1]["marketing_channel"], "All other channels")
        self.assertEqual(rows[-1]["attributed_orders"], 2)
        self.assertEqual(next(r["attributed_orders"] for r in rows if r["marketing_channel"] == "No signals"), 1)
        self.assertEqual(sum(r["attributed_orders"] for r in rows), 98)

    def test_known_run_rate_and_paid_settlements(self):
        def subscription(mrr, active=True, dunning=False, bundle=False):
            return dict(platform="recharge", subscription_currency_code="USD", subscription_mrr=mrr, is_active=active,
                        is_dunning=dunning, is_bundle_component=bundle)
        self.insert("dim_subscriptions", [subscription(20), subscription(None), subscription(5, active=False, dunning=True),
                                          subscription(None, active=False, dunning=True), subscription(7, bundle=True)])
        self.assertEqual(self.query("mrr-exposure"), [{
            "currency": "USD", "platform": "recharge", "active_recovery_mrr": 0, "monthly_run_rate": 20, "at_risk_mrr": 5, "unknown_mrr_subscriptions": 2,
            "excluded_bundles": 1}])
        self.insert("obt_subscription_charges", [
            dict(charge_id=key, charge_sequence="recurring", is_settled_charge=True, charge_net_amount=Decimal(net),
                 charge_currency_code="USD", charge_process_date=date(2026, 11, 3)) for key, net in [("paid", 30), ("free", 0), ("refunded", 0)]])
        self.assertEqual(self.query("collections"), [
            {"currency": "USD", "billing_type": "recurring", "settlements": 1, "collected": Decimal("30.00")}])

    def test_worklist_filters_reach_every_open_record(self):
        # 150 open orders: the filters narrow all of them on the server, not the 100 the list shows. The statement
        # reads one row past the list (modules.ts LIST_ROWS), so the page can tell the list is partial.
        # Order #10nn is nn hours old, so the oldest is #1149; every third one is partially fulfilled.
        self.insert("rpt_shopify_order_fulfillment", [
            dict(order_id=str(1000 + n), order_name=f"#{1000 + n}", fulfillable_quantity=1,
                 order_fulfillment_status="partial" if n % 3 == 0 else "unfulfilled",
                 order_created_at=NOW - timedelta(hours=n, minutes=30), orders_synced_at=NOW,
                 order_admin_url=f"https://admin.shopify.com/store/demo/orders/{1000 + n}") for n in range(150)])
        everything = self.query("fulfillment")
        self.assertEqual((len(everything), everything[0]["matching_records"]), (101, 150))
        self.assertEqual(everything[0]["order_admin_url"], "https://admin.shopify.com/store/demo/orders/1149")
        # Partial and 24 to 48 hours old: #1024, #1027 … #1045. A name search keeps those starting #104.
        band = dict(status="partial", age_from=24, age_below=48)
        self.assertEqual({r["matching_records"] for r in self.query("fulfillment|filtered", **band, search="10")}, {8})
        matched = self.query("fulfillment|filtered", **band, search="104")
        self.assertEqual([(r["order_reference"], r["matching_records"]) for r in matched], [("#1045", 2), ("#1042", 2)])
        self.assertEqual([r["order_reference"] for r in self.query("fulfillment|filtered", **band, search="1042")],
                         ["#1042"])

    def test_ticket_filters_match_missing_values_and_search_subjects(self):
        base = dict(ticket_status="open", is_ticket_spam=False, ticket_communication_channel="email",
                    ticket_priority="high", ticket_created_at=NOW - timedelta(hours=5))
        self.insert("obt_customer_support_tickets", [
            dict(base, sm_ticket_key="a", ticket_id="11", ticket_subject="Refund for order", ticket_assignee_team_name=None,
                 ticket_url="https://acme.gorgias.com/app/ticket/11"),
            dict(base, sm_ticket_key="b", ticket_id="12", ticket_subject="Refund please", ticket_assignee_team_name="  "),
            dict(base, sm_ticket_key="c", ticket_id="13", ticket_subject="Refund", ticket_assignee_team_name="Returns"),
            dict(base, sm_ticket_key="d", ticket_id="14", ticket_subject="Where is it?", ticket_assignee_team_name=None),
            dict(base, sm_ticket_key="e", ticket_id="15", ticket_subject="Refund", ticket_assignee_team_name=None,
                 ticket_priority="normal"),
            dict(base, sm_ticket_key="f", ticket_id="16", ticket_subject="Refund", ticket_assignee_team_name=None,
                 is_ticket_spam=True),
        ])
        queue = self.query("customer-service")
        self.assertEqual([(r["ticket_id"], r["team"]) for r in queue][:3], [("11", None), ("12", None), ("13", "Returns")])
        self.assertEqual(queue[0]["ticket_url"], "https://acme.gorgias.com/app/ticket/11")
        matched = self.query("customer-service|filtered", priority="high", channel="email", search="refund")
        self.assertEqual([(r["ticket_id"], r["subject"], r["matching_records"]) for r in matched],
                         [("11", "Refund for order", 2), ("12", "Refund please", 2)])
        options = {(r["roster"], r["option_value"]): r["records"] for r in self.query("customer-service|options")}
        self.assertEqual(options[("team", None)], 4)
        self.assertEqual(options[("team", "Returns")], 1)
        self.assertEqual(options[("priority", "high")], 4)

    def test_inventory_drilldown_lists_one_sku_everywhere(self):
        position = dict(source_system="shopify", inventory_location_type="warehouse", is_inventory_default_total_eligible=True,
                        is_inventory_quantity_eligible=True, product_title="Everyday Tote")
        self.insert("obt_inventory_positions", [
            # Production stores SKUs trimmed and lowercased; legacy or demo tables can keep store casing and padding.
            dict(position, sm_inventory_position_key="1", sku="sku-1", inventory_location_name=None,
                 inventory_quantity_available=3, inventory_quantity_on_hand=5, inventory_quantity_committed=2),
            dict(position, sm_inventory_position_key="2", sku="sku-1", inventory_location_name="Austin",
                 inventory_quantity_available=0),
            dict(position, sm_inventory_position_key="3", sku=" F0C ", inventory_location_name=None,
                 inventory_quantity_available=1),
        ])
        rows = self.query("inventory")
        self.assertEqual([(r["sku"], r["matching_records"]) for r in rows], [("sku-1", 3), (" F0C ", 3), ("sku-1", 3)])
        for sku in ("sku-1", "SKU-1", " sku-1 "):
            matched = self.query("inventory|filtered", sku=sku, search="tote")
            self.assertEqual([(r["inventory_quantity_available"], r["inventory_quantity_on_hand"],
                               r["inventory_quantity_committed"]) for r in matched], [(3, 5, 2)])
        for sku in ("f0c", "F0C", " F0C "):
            matched = self.query("inventory|filtered", sku=sku, search="tote")
            self.assertEqual([(r["sku"], r["inventory_quantity_available"]) for r in matched], [(" F0C ", 1)])
        options = {(r["roster"], r["option_value"]): r["records"] for r in self.query("inventory|options")}
        self.assertEqual(options, {("location", None): 2, ("location", "Austin"): 1})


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
    "obt_subscription_charges": {"charge_created_at"},
    "obt_subscriptions": {"subscription_created_at"},
    "dim_subscriptions": {"subscription_created_at"},
    "rpt_fulfillment_backlog_daily": {"snapshot_date"},
    "rpt_subscription_signup_cohort_retention": {"cohort_month"},
    "rpt_subscriptions_performance_daily": {"date"},
    "rpt_support_backlog_daily": {"snapshot_date"},
    "rpt_shopify_order_fulfillment": {"order_fulfillment_status", "order_created_at"},
}


def unbounded_reads(key):
    """The history tables a statement reads with no bound BigQuery can prune by: a comparison of the
    bounding column (or a column a subquery derives from it) with constants and parameters, in the WHERE
    of the SELECT that reads the table or of one wrapping it as a subquery."""
    tree = parse_one(STATEMENTS[key]["query"], read="bigquery")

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


class BoundedReads(unittest.TestCase):
    # The sections that still read every partition of a table laid out by creation month, because what
    # they show is not bounded by creation: current state (open tickets, failed and queued charges, active
    # subscriptions), events by another date (tickets closed, charges processed, subscriptions ended, any
    # time after creation) and subscriber cohorts. Each reads a few columns; SourceMedium plans tables laid
    # out for them. The list is exact: a new full read fails here, and so does a listed read that becomes
    # bounded until it leaves the list.
    WHOLE_HISTORY_READS = {
        "billing-queue": ["obt_subscription_charges"], "collections": ["obt_subscription_charges"],
        "first-renewal": ["obt_subscription_charges"], "cohort-value": ["obt_subscription_charges", "obt_subscriptions"],
        "cancel-reasons": ["obt_subscriptions"], "mrr-exposure": ["dim_subscriptions"],
        "renewal-stock": ["dim_subscriptions", "obt_subscriptions"],
        "customer-service": ["obt_customer_support_tickets"], "customer-service|filtered": ["obt_customer_support_tickets"],
        "customer-service|options": ["obt_customer_support_tickets"], "service-age": ["obt_customer_support_tickets"],
        "closed-tickets": ["obt_customer_support_tickets"],
        "service-quality": ["obt_customer_support_ticket_messages", "obt_customer_support_tickets"],
    }

    def test_every_section_bounds_its_history_reads(self):
        found = {key: sorted(tables) for key in STATEMENTS if (tables := unbounded_reads(key))}
        self.maxDiff = None
        self.assertEqual(found, self.WHOLE_HISTORY_READS)


if __name__ == "__main__":
    unittest.main()
