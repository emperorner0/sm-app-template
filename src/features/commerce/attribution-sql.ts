// Credit stays on touch rows. Determine endpoints and eligibility before any channel selection.
export function journeySql(journeys: string, orders: string, signals: string) {
  return `WITH -- One row per order and credited channel, regardless of repeat visits.
by_channel AS (
 SELECT sm_store_id, purchase_sm_order_key AS sm_order_key, dimension_value.marketing_channel AS channel,
   SUM(first_touch_conversion_impact.marketing_channel) AS f,
   SUM(linear_conversion_impact.marketing_channel) AS m,
   SUM(last_touch_conversion_impact.marketing_channel) AS l,
   COUNTIF(sm_event_name='purchase') AS purchases,
   MAX(IF(sm_event_name='purchase', days_to_conversion.marketing_channel, NULL)) AS lag_days
 FROM ${journeys}
 WHERE sm_store_id = @store_id AND DATE(purchase_local_datetime) BETWEEN @from AND @to
 GROUP BY 1,2,3
), paths AS (
 SELECT sm_store_id, sm_order_key,
   MAX(IF(f>0,channel,NULL)) AS opener, MAX(IF(l>0,channel,NULL)) AS closer,
   ARRAY_AGG(STRUCT(channel AS channel,f AS f,m AS m,l AS l)) AS touches,
   MAX(lag_days) AS lag_days, COUNTIF(m>0) AS channel_count,
   CASE WHEN SUM(purchases) != 1 THEN 'Incomplete journey'
        WHEN SUM(f)=1 AND SUM(l)=1 AND ABS(SUM(m)-1)<0.00001
          AND COUNTIF((f>0 OR l>0 OR m>0) AND NULLIF(TRIM(channel),'') IS NULL)=0 THEN 'Comparable'
        WHEN SUM(f)=0 AND SUM(l)=0 AND SUM(m)=0 THEN 'No channel credit'
        ELSE 'Incomplete credit' END AS status
 FROM by_channel GROUP BY 1,2
), online AS (
 SELECT sm_store_id, sm_order_key,order_processed_at_local_datetime,
   CASE WHEN sm_valid_order_index=1 THEN 'First purchase'
        WHEN sm_valid_order_index>1 AND is_recurring_subscription_order THEN 'Repeat recurring'
        WHEN sm_valid_order_index>1 AND NOT is_recurring_subscription_order THEN 'Repeat other'
        ELSE 'Unknown' END AS cohort
 FROM ${orders}
 WHERE sm_store_id = @store_id AND DATE(order_processed_at_local_datetime) BETWEEN @from AND @to AND sm_channel='online_dtc' AND is_order_sm_valid AND sm_order_key IS NOT NULL
), population AS (
 SELECT sm_store_id, sm_order_key, order_processed_at_local_datetime,cohort, COALESCE(status,'No linked journey') AS coverage,
   opener, closer, channel_count, lag_days, touches
 FROM online LEFT JOIN paths USING(sm_store_id,sm_order_key)
),
 evidence AS (
 SELECT sm_store_id,sm_order_key,
 CASE WHEN COUNT(DISTINCT IF(sm_utm_final_source_priority=1,sm_marketing_channel,NULL))>1
       THEN 'Conflicting primary channels'
      ELSE COALESCE(MAX(IF(sm_utm_final_source_priority=1,sm_marketing_channel,NULL)), 'No primary channel') END AS primary_channel,
 COUNTIF(evidence_type='zero_party_candidate' AND evidence_source='pps_response' AND NULLIF(TRIM(attribution_signal_parsed),'') IS NOT NULL)>0 AS survey,
 COUNTIF(evidence_type='order_discount_code')>0 AS discount
 FROM ${signals} WHERE sm_store_id = @store_id AND order_processed_at >= TIMESTAMP_SUB(TIMESTAMP(@from), INTERVAL 1 DAY) AND order_processed_at < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL 2 DAY) GROUP BY 1,2
)
-- Each order contributes its counts on just one row, even on a return path.
, contributions AS (
 SELECT population.sm_order_key, order_processed_at_local_datetime,cohort, coverage, IF(coverage='Comparable',opener,NULL) AS first_channel,
   IF(coverage='Comparable',closer,NULL) AS last_channel, touch.channel,
   COALESCE(primary_channel,'No signals') AS assignment, survey, discount,
   channel_count, population.lag_days, touch.f,touch.m,touch.l, (coverage!='Comparable' OR touch.f=1) AS counted
 FROM population LEFT JOIN evidence USING(sm_store_id,sm_order_key)
 LEFT JOIN UNNEST(IF(coverage='Comparable',touches,[])) AS touch ON TRUE
 WHERE coverage!='Comparable' OR touch.f>0 OR touch.m>0 OR touch.l>0
)
SELECT cohort,coverage,first_channel,last_channel,channel,assignment,
 COUNTIF(counted) AS orders, SUM(f) AS first_credit, SUM(m) AS linear_credit, SUM(l) AS last_credit,
 COUNTIF(m>0 AND channel!=first_channel AND channel!=last_channel) AS assists,
 COUNTIF(counted AND channel_count>1 AND first_channel=last_channel) AS return_paths,
 COUNTIF(counted AND lag_days=0) AS same_day, COUNTIF(counted AND lag_days>7) AS slow,
 COUNTIF(counted AND lag_days IS NOT NULL) AS timed,
 COUNTIF(counted AND survey) AS surveys, COUNTIF(counted AND discount) AS codes,
 MAX(sm_order_key) AS example_key, REPLACE(CAST(MAX_BY(order_processed_at_local_datetime,sm_order_key) AS STRING),' ','T') AS example_time
FROM contributions GROUP BY 1,2,3,4,5,6`;
}

export function paidAttributionSql(ads: string) {
  return `WITH placements AS (
SELECT source_system AS platform, ad_campaign_name AS campaign, ad_name AS creative,
 CASE WHEN sm_channel IS NULL OR sm_channel!='online_dtc' THEN 'Outside Online DTC'
      WHEN LOWER(ad_campaign_tactic)='brand' THEN 'Brand'
      WHEN waterfall_level='channel_level' THEN 'Channel only'
      WHEN waterfall_level='campaign_level' THEN 'Campaign'
      WHEN waterfall_level='ad_group_level' THEN 'Ad group'
      WHEN waterfall_level='ad_level' THEN 'Ad'
      ELSE 'Unknown level' END AS credit_scope, ad_campaign_id, ad_group_id, ad_id,
 SUM(ad_spend) AS spend, SUM(ad_platform_reported_conversions) AS platform_conversions,
 SUM(sm_first_touch_conversions) AS first_credit, SUM(sm_linear_conversions) AS linear_credit,
 SUM(sm_last_touch_conversions) AS last_credit,
 -- Window totals include all matching placement groups before the top-100 cutoff.
 COUNT(*) OVER () AS placement_count,
 SUM(SUM(ad_spend)) OVER () AS total_spend,
 SUM(SUM(sm_last_touch_conversions)) OVER () AS total_last
FROM ${ads} WHERE sm_store_id = @store_id AND date BETWEEN @from AND @to
GROUP BY 1,2,3,4,ad_campaign_id,ad_group_id,ad_id
ORDER BY spend DESC, platform, campaign, creative, ad_campaign_id, ad_group_id, ad_id, credit_scope
LIMIT 100
)
SELECT platform, campaign,
 IF(COUNT(*) OVER (PARTITION BY platform,campaign,creative,credit_scope)>1,
    CONCAT(COALESCE(creative,'Unnamed'), ' · ', COALESCE(ad_campaign_id,'–'), '/',
           COALESCE(ad_group_id,'–'), '/', COALESCE(ad_id,'–')), creative) AS creative,
 credit_scope, spend, platform_conversions, first_credit, linear_credit, last_credit,
 placement_count, SAFE_DIVIDE(SUM(spend) OVER (), total_spend) AS listed_spend_share,
 SAFE_DIVIDE(SUM(last_credit) OVER (), total_last) AS listed_last_share
FROM placements
ORDER BY spend DESC, platform, campaign, placements.creative, ad_campaign_id, ad_group_id, ad_id, credit_scope`;
}
