# /// script
# requires-python = ">=3.10"
# dependencies = ["duckdb==1.4.3", "sqlglot==28.10.1"]
# ///
"""Run the Multi-touch attribution and Attribution health SQL, exactly as src/features/mta emits it, over
small offline fixtures (tests/sql_harness.py). No warehouse is read.

Run: uv run --script tests/test_mta_sql.py (needs node_modules; `pnpm check` runs it when uv is installed).
"""
import unittest

from sql_harness import SqlCase, emit_statements, unbounded_reads

STATEMENTS = emit_statements("tests/unit/mta-sql-statements.test.ts")


class MtaSql(SqlCase):
    statements = STATEMENTS

    def test_every_statement_executes_and_bounds_its_history_reads(self):
        for key, statement in STATEMENTS.items():
            with self.subTest(key):
                self.assertEqual(unbounded_reads(statement), set())
                rows = self.query(key)
                if key == "mta_health":
                    # GROUPING SETS includes the grand total even with no orders.
                    total, = rows
                    self.assertEqual(total["kind"], "total")
                    self.assertFalse(total["orders"])
                    self.assertIsNone(total["revenue"])
                else:
                    self.assertEqual(rows, [])

    def test_preserves_one_order_scope_and_separates_missing_credit(self):
        when = "2026-11-04 07:00:00"
        # Each order's last credited channel, then the source its own evidence names.
        last = {"same": "meta", "changed": "meta", "brand": "meta", "conflict": "meta", "renewal": "google"}
        source = {"changed": ["google"], "brand": ["google_brand_search"], "conflict": ["google", "meta"]}
        for key in ["same", "changed", "brand", "conflict", "renewal", "offline", "untagged", "no-journey"]:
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
                    dimension_value={"marketing_channel": "(other)" if key == "untagged" else last.get(key, "meta")},
                    attribution_metadata={"event_utm_source": "(not set)"},
                    unique_dimension_value_count={"marketing_channels": 1},
                    sm_is_purchase_attributable_by={"marketing_channels": key != "untagged"},
                    last_touch_conversion_impact={"marketing_channel": int(event == "visit" and key != "untagged")})])
            for channel in source.get(key, ["meta"]):
                self.insert("fct_order_attribution_signals", [dict(sm_order_key=key, order_processed_at=when,
                    sm_utm_final_source_priority=1, sm_marketing_channel=channel)])
        totals = {r["bucket"]: r["orders"] for r in self.query("mta_compare")}
        # No journey credits brand search, so that order could not have matched. Only the renewal, which these
        # filters leave out, credits google: whether a channel can be credited never depends on them.
        self.assertEqual(totals, {"same": 1, "different": 1, "outside": 1, "missing": 1, "uncredited": 2})
        for filters, orders, credited in [({}, 6, 4), ({"include_renewals": True}, 7, 5),
                                           ({"direct": "exclude", "unset": "exclude"}, 5, 3)]:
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

    def test_bounds_examples_after_counting_all_filtered_orders(self):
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

    def test_compare_does_not_choose_an_arbitrary_last_touch_or_count_other_stores(self):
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

    def test_ads_total_every_level_and_keep_what_names_no_ad_past_the_cap(self):
        def spend(level, ad_id=None, **values):
            return dict(date="2026-11-04", sm_channel="online_dtc", source_system="meta_ads", waterfall_level=level,
                        ad_id=ad_id, ad_campaign_name="Summer", ad_spend=10, sm_last_touch_revenue=5, **values)
        self.insert("rpt_ad_attribution_performance_daily", [
            *[spend("ad_level", str(i)) for i in range(201)],
            # Neither a lower level nor an ad row without an ID can be credited to one ad.
            {**spend("campaign_level"), "ad_spend": 1, "sm_last_touch_revenue": 700},
            {**spend("ad_level"), "ad_spend": None, "sm_last_touch_revenue": 30},
            spend("ad_level", "brand", ad_campaign_tactic="Brand"),
            {**spend("ad_group_level"), "sm_channel": "amazon"}, {**spend("ad_level", "b"), "sm_store_id": "b"}])
        rows = self.query("mta_ads")
        ads = [r for r in rows if r["ad_id"] is not None]
        rest, = [r for r in rows if r["ad_id"] is None]
        self.assertEqual((len(ads), rest["platform"], rest["spend"], rest["last_revenue"]), (200, None, 1, 730))
        self.assertEqual({(r["ad_count"], r["total_spend"], r["total_last_revenue"]) for r in rows}, {(201, 2011, 1735)})


if __name__ == "__main__":
    unittest.main()
