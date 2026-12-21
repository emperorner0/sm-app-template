# Working with your data

What you need to write a query: the relations, the store scope, money, dates,
comparisons and the cache. What each report shows, and which sources it needs,
is in [reports.md](reports.md). To check that a number is right, follow
[reconciliation.md](reconciliation.md).

## See the warehouse before writing SQL

**SourceMedium MCP (optional, development only).** The app never uses it at
runtime. Your agent signs in with your own SourceMedium login, so it sees what
you can see, and no app secret is involved.

- Claude Code: this repository's `.mcp.json` already points at
  `https://mcp.sourcemedium.com/mcp`. Run `/mcp`, pick **sourcemedium**, sign in.
- Codex: `codex mcp add sourcemedium --url https://mcp.sourcemedium.com/mcp`,
  then `codex mcp login sourcemedium`.
- Cursor: add `{"mcpServers": {"sourcemedium": {"url": "https://mcp.sourcemedium.com/mcp"}}}`
  to `~/.cursor/mcp.json`, then **Login** in Cursor's MCP settings.

Use `get_data_context` (your project and datasets), `search_data_catalog`
(search, and describe tables with its `tables` argument) and `query_metrics`.
Full guide: https://sourcemedium.com/docs/ai-analyst/connect-an-ai-assistant

**`pnpm schema <relation>`** prints a relation's columns and types through the
app's own connection (never rows). Without live configuration it prints a bundled
snapshot of SourceMedium's published schema, which may differ from yours. A cloud
agent can run it with [managed development](managed.md#cloud-agents) for a
hosted app, or with the [Development app
credential](cloud.md#debug-with-live-data) for a copy you deploy yourself. MCP is
not required for either.

## Warehouse relations

`warehouse.table()` builds the fully qualified name from your configuration:
`table("obt_orders")` for SourceMedium's transformed dataset,
`table("dim_data_dictionary", "metadata")` for its metadata dataset, and
`table("customized_views.my_table")` for any other dataset in your warehouse
project that the app can read. The app reads these:

| Relation                                                                                                      | Read by                                                                  |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `rpt_executive_summary_daily`                                                                                 | Overview, Performance tables, All stores, each store's first day of data |
| `rpt_ad_performance_daily`                                                                                    | Paid marketing, Creatives, Performance tables                            |
| `rpt_ad_creative_assets`                                                                                      | Creatives' assets and card images                                        |
| `obt_orders`                                                                                                  | Orders, Geography, Order journeys, Attribution health                    |
| `obt_order_lines`                                                                                             | Products, Inventory days of cover                                        |
| `dim_product_variants`                                                                                        | Products thumbnails                                                      |
| `rpt_cohort_ltv_by_first_valid_purchase_attribute_no_product_filters`                                         | Retention                                                                |
| `rpt_live_executive_summary_hourly`                                                                           | Today (Live)                                                             |
| `rpt_subscriptions_performance_daily`, `rpt_subscription_signup_cohort_retention`, `obt_subscription_charges` | Subscriptions                                                            |
| `obt_subscriptions`, `dim_subscriptions`                                                                      | Subscriptions, Inventory's upcoming renewals                             |
| `obt_inventory_positions`                                                                                     | Inventory                                                                |
| `rpt_shopify_order_fulfillment`, `rpt_fulfillment_backlog_daily`                                              | Fulfillment                                                              |
| `obt_customer_support_tickets`, `obt_customer_support_ticket_messages`, `rpt_support_backlog_daily`           | Customer service                                                         |
| `fct_order_attribution_signals`                                                                               | Orders detail, Order journeys                                            |
| `obt_purchase_journeys_with_mta_models`, `rpt_ad_attribution_performance_daily`                               | The Attribution group's three reports (experimental models)              |
| `dim_stores`                                                                                                  | Store list, time zones, reporting currency                               |
| `dim_data_dictionary`, `dim_semantic_metric_catalog` (metadata dataset)                                       | [Metadata](#metadata)                                                    |

An experimental model's dataset name follows your tenant, so read it from the
data dictionary with `experimentalDataset()` (`src/lib/data/catalog.server.ts`),
never derive it.

Grain and traps:

- `rpt_executive_summary_daily` has one row per store, sales channel,
  sub-channel and date. It includes forward-dated target rows, and published
  targets coalesce missing values to zero, so a zero can mean no target.
- `rpt_ad_performance_daily` is per ad per day. It can differ from the summary's
  ad spend by cents for the same store and dates, so do not reconcile one against
  the other in code.
- `obt_orders` has one row per order, `obt_order_lines` one per order line.
- The cohort report has one row per channel, acquisition cohort month, month age
  and acquisition dimension/value slice. Slices overlap; never sum across them.
  Its unsegmented rows are `acquisition_order_filter_dimension = 'no_filters'`
  with `sm_order_line_type = 'all_orders'`. Its legacy `cohort_month_*` fields are
  misleading: some published implementations sum them across every age.
- The summary's `new_customer_count` did not reconcile to distinct first-purchase
  customers. Check it before building acquisition ratios such as CAC on it.
- Summary order counts are published FLOAT64 order measures. They are not
  counts of valid orders in `obt_orders`, or of distinct customers.

## Sales channels and ad platforms

`sm_channel` is where an order was sold. The summary relation publishes a row for
every channel, including `draft_orders`, `exchanged`, `excluded` and
`*_via_shopify` rows. Those are not sales, and `*_via_shopify` repeats orders
already counted in their direct channel. SourceMedium counts these as valid:
`online_dtc`, `amazon`, `retail`, `wholesale`, `tiktok_shop`, `walmart.com`,
`target.com`, `ebay`, `etsy` and
`shopify_marketplace_connect_unknown_marketplace`.

Summary order measures count valid channels only, through `summaryMeasure()` in
`src/lib/data/channel-sql.ts`. `src/lib/summary-measures.ts` classifies each
column and sample data shares it; a test checks the predicate against the
vendored catalog definition. Ad spend and sessions count every row, so MER
divides valid revenue by all spend. `SALES_CHANNEL_PREDICATE` takes one bound
channel or a JSON list of them.

An ad platform is `rpt_ad_performance_daily.source_system`, such as `meta_ads` or
`google_ads`. That relation's `sm_channel` is the sales channel an ad is credited
to (for example `online_dtc` for every platform), so it never identifies the
platform. Show platform names with `adPlatformLabel()` (`src/lib/ad-platforms.ts`)
and keep the published value in URLs, SQL and CSV. `facebook_ads` reads as
`meta_ads` and `tiktok` as `tiktok_ads` (`AD_PLATFORM_ALIASES`), including in old
links, so a store with both counts each campaign and creative once. Campaign and
creative IDs are unique only within an ad platform. Never carry a sales channel
into an ad platform filter or the reverse.

## Store scope

Individual report queries filter one store with `sm_store_id = @store_id`. Two
views read a list of stores instead: All stores
(`src/features/stores/bigquery.ts`) and Today (Live)
(`src/features/live/bigquery.ts`, which does so even for one store). Both take
the IDs from `loadStores()`, never from browser input, bind them as a JSON STRING
parameter and filter with `IN UNNEST(JSON_VALUE_ARRAY(@store_ids))`. A
fixed-store deployment cannot ask either for all stores. Neither adds money or
counts across stores.

A copy you deploy yourself can set runtime `APP_STORE_ID` to restrict it to one
store. The store list is filtered in SQL too, so unrelated stores neither appear
nor count toward its 50-store limit. Empty or unset keeps every store.

Store data functions start with `await requireViewer({ storeId: filters.storeId })`;
live functions use `{ live: true, storeId: filters.storeId }`. This also protects
sample reads. The scoped warehouse refuses queries without exactly one matching
STRING `store_id` parameter before making a network call. Keep the
`sm_store_id = @store_id` predicate on every source read; the guard checks the
parameter, not the SQL. `pnpm check` fails any SQL template under `src/features`
that reads `warehouse.table(...)` without its own copy of the predicate
(`scripts/lib/store-scope.ts` holds the list-of-stores variants), and each view's
`live-contract.test.ts` checks the parameters. A textual check cannot prove every
join is scoped, so review joins and subqueries. Store-free custom data needs a
deliberate authorization design before you expose it from a restricted
deployment. After that review, list the file and its reason in
`STORE_SCOPE_EXEMPT`; never add a placeholder predicate to satisfy the check.

The store switcher and All stores come from `dim_stores`, and URLs carry
`?store=<sm_store_id>`, so renaming a store breaks no links. The list has one row
per active store with `sm_store_id`, `store_name`, `store_url`, `store_logo_url`, `brand_name`,
`store_timezone` ([dates](#dates)) and `store_currency_code`
([money](#money-and-currency)). A store is labeled by its name, then its website
domain, then its ID; `storeLabels` in `app.config.ts` overrides that. More than 50
stores or a duplicate ID is an error rather than an incomplete list. A missing
table or a permission or schema error is reported, an empty dimension lists no
stores, and the app never builds a store list from report rows. It is not an
authorization policy: historical IDs may still have report data.

Orders are listed by `order_processed_at_local_datetime`, the column
SourceMedium partitions `obt_orders` on, so a date range reads only the months
it covers. Filter large tables on their partition column whenever you can.
Tables laid out by a UTC time (tickets, messages, subscriptions, attribution
signals, Shopify fulfillment orders) are bounded with `utcNear` and `utcSince`
in `src/features/commerce/bigquery.ts`. A local date is within a day of the UTC
one, so they widen the store-local range by a day, and further where a record
can come before what it belongs to: a ticket's reply is read from messages
created up to two days before the period. `tests/sql_harness.py` lists each
history table's bounding columns, and the SQL tests fail on a read that bounds none;
the reads that creation time cannot bound (open subscriptions and tickets,
tickets closed or charges processed long after creation, subscriber cohorts) are
listed by view in `tests/test_commerce_sql.py`.

## Writing a query

Inside your guarded loader:

```ts
const { warehouse } = await requireViewer({ live: true, storeId: filters.storeId });
const result = await warehouse.query({
  name: "top_products", // becomes the sm_query job label
  maxRows: 200,
  partial: true, // a list that says when more matched; see below
  sql: `
    SELECT product_title, SUM(units) AS units
    FROM ${warehouse.table("your_relation")}
    WHERE sm_store_id = @store_id AND date BETWEEN @start_date AND @end_date
    GROUP BY product_title
    ORDER BY units DESC
    LIMIT @limit`,
  params: [
    { name: "store_id", type: "STRING", value: filters.storeId },
    { name: "start_date", type: "DATE", value: filters.range.from },
    { name: "end_date", type: "DATE", value: filters.range.to },
    { name: "limit", type: "INT64", value: 201 },
  ],
});
return {
  rows: decodeRows(TopProductRow, result.rows, "your_relation"),
  truncated: result.truncated,
};
```

- Browser input only ever becomes a parameter value, or picks a key from a
  fixed map in code (see `creatives/bigquery.ts`). Never concatenate it into SQL,
  and do not build a general query builder.
- Aggregate in SQL. `maxRows` bounds the rows returned across pages. More rows
  than that fail with `result_too_large`, so a total or picker is never computed
  from part of a result. A list that can say it is partial sets `partial: true`
  and reads `result.truncated`: pass it to `<DataTable truncated={data.truncated}>`
  or show the view's truncation warning. The client also stops when response
  bodies exceed 10 MiB in total, and throws instead of returning partial totals.
- `LIMIT` bounds output, not cost: BigQuery bills the columns scanned. Filter on
  a partition column and select fewer columns. Each query also carries a byte
  ceiling (`BIGQUERY_MAX_BYTES_BILLED`, default 1 GiB).
- Each query has one 30-second deadline. A query that is still running is
  polled, never resubmitted; on a deadline the app asks BigQuery to cancel it.
- Keep a page to a few queries. On the demo warehouse, pages took 1 to 2.5
  seconds from Cloudflare's edge.

## Decoding rows exactly

BigQuery returns every value as text. Decode with `bq.*` in a Zod schema:

| BigQuery  | Decoder          | In TypeScript                                 |
| --------- | ---------------- | --------------------------------------------- |
| STRING    | `bq.string()`    | `string`                                      |
| INT64     | `bq.int64()`     | `bigint`, every digit kept                    |
| FLOAT64   | `bq.float64()`   | `number`, must be finite                      |
| NUMERIC   | `bq.numeric()`   | exact decimal string                          |
| DATE      | `bq.date()`      | `"2026-10-04"`, a calendar date, no time zone |
| TIMESTAMP | `bq.timestamp()` | `{ micros: bigint, iso: string }`             |
| BOOL      | `bq.bool()`      | `boolean`                                     |

Add `.nullable()` for nullable columns. A row that does not match names the
relation and column on screen, so a schema change is obvious. Format values on
the server with `src/lib/format.ts`; `toChartNumber` refuses to round a large
integer into a plausible-looking chart value.

## Money and currency

`dim_stores.store_currency_code` is the source of truth for each store's
reporting currency. Reports, the footer, the agent prompt and CSV
`reporting_currency` use it, with no currency setup. A missing, blank or
unrecognized code leaves amounts unlabeled, and the footer says the currency is
unknown.

`app.config.ts` can override it: a store's `reportingCurrencies` entry takes
precedence over the deployment's `currency`, which otherwise defaults to the
metadata code. A null per-store override leaves that store unlabeled. Neither
metadata nor an override converts anything. Sample amounts stay in USD. The app
reuses a store's currency and time zone for an hour, and the store list behind
them may be up to a day old while it refreshes; Refresh data rereads both.

A recognized code is a real ISO 4217 code the runtime publishes (`isCurrency` in
`src/lib/format.ts`). Formatting respects minor units (JPY has none, BHD has
three) and disambiguates dollars (`CA$`, `A$`) in the configured locale.

`store_currency_code` is the store's reporting currency as SourceMedium holds it
(Currency & region). When SourceMedium's currency conversion is enabled for a
store, supported standard monetary fields are converted into that same code, so
the app trusts it without checking the data. Unsupported ad sources keep their
account currency. Amazon Ads and Amazon orders are converted into the store's
currency with or without conversion. Manually configured costs are not converted.
Before combining inputs, confirm that order, ad, platform-reported revenue and
cost currencies match for the store. Gross profit requires costs in the revenue
currency. If inputs differ, align them upstream or narrow the view; setting or
blanking a label cannot repair a mixed-currency calculation. See SourceMedium's
[reporting currency
rules](https://sourcemedium.com/docs/help-center/core-concepts/data-definitions/reporting-currency).

- Read published fields (`order_net_revenue`, `ad_spend`) and pass the report
  store's currency to `formatMoney`. Chart axis ticks stay compact numbers
  without a symbol, because that formatter is shared with counts.
- Inspect each column's type. Order revenue and ad spend are NUMERIC: decode
  with `bq.numeric()` and keep exact decimal text. Platform-reported revenue is
  FLOAT64: decode with `bq.float64()`; it is approximate at the source.
- Add NUMERIC values with `sumDecimals` (`src/lib/data/decimal.ts`), never as
  JavaScript numbers. Ratios use `decimalToNumber` and `ratio`.
- Never add money across stores.
- To reconcile orders, inspect `order_original_currency_code`,
  `order_converted_currency_code`, `is_order_currency_canonicalized` and the
  `order_original_*` and `order_converted_*` amounts. `order_currency_code` is
  the source transaction currency; do not label report money with it.
- The summary and advertising tables carry no currency code per row. Verify their
  upstream currency contract instead of inferring it from store metadata.
- Discounts and refunds are normally negative amounts. Read published net revenue
  rather than subtracting them again.

## Dates

Warehouse dates are calendar dates in each store's SourceMedium time zone,
`dim_stores.store_timezone`. That zone sets today, the presets, the default range
(ending yesterday) and the latest selectable end date, and each dated report's
footer names it. There is no setting and no UTC default. Where `dim_stores` has
no recognized zone for a store (or is not published, or the store list fails),
the zone is the UTC offset SourceMedium applied to the store's recent orders,
preferring non-Amazon sources. A listed store with neither shows an error rather
than a guessed date. It is not every source's date convention: Amazon order local
times use America/Los_Angeles.

In a view, take today and the zone from `ReportContext.today` and
`ReportContext.timeZone`; a route handler calls `resolveReportStore()` in
`src/lib/data/stores.server.ts`, as `csvExport()` does. Moments such as
**Loaded at** and an order's created time show in the store's zone, named. Never
use the server clock's date or UTC.

Date presets (`src/lib/filters.ts`) are completed days: Yesterday; Last 7, 14,
28, 30, 90 and 365 days; Week to date and Last week (Monday to Sunday); Month,
Quarter and Year to date; and Last month, Last quarter and Last year. To date
runs from the start of the period holding yesterday through yesterday, so on a
period's first day it is the whole period that just ended.

A URL names a preset (`range=last-28-days`), so a bookmark resolves it against
the store's date on every visit. Explicit `from` and `to` win over `range`. Copy
report link, downloads and All stores rows pin the applied dates
(`ReportContext.dates.fixed`) and keep `range`, so the reader sees that period
with the preset's comparisons; other links keep a preset rolling
(`ReportContext.dates.live`). An unsupported or invalid date in a URL shows a
correction message.

Detail views hold `dateRange.maxDays` (92, any quarter). Overview and Performance
tables hold `appConfig.summaryMaxDays` (366). Pass the same maximum to
`ReportPage` and `csvExport`. Presets longer than a view's maximum are not
offered.

## Period comparisons

A report can compare the selected range with up to two baselines at once, and
what a baseline means depends on what the range is (`rangeIntent()` in
`src/lib/comparison.ts`, which owns the date rules and arithmetic). A preset says
what it is, so Quarter to date in October compares with the previous quarter even
though its dates look like Month to date. Dates without a preset are judged
against the store's date:

| Selected range                   | Previous period                                     | Same period last year       | Same weekdays last year |
| -------------------------------- | --------------------------------------------------- | --------------------------- | ----------------------- |
| One day                          | Same weekday a week earlier                         | Same calendar date          | 364 days earlier        |
| Rolling N days ending yesterday  | The N days before                                   | Both dates one year earlier | 364 days earlier        |
| A full week / week to date       | The week before / its same weekdays                 | Both dates one year earlier | 364 days earlier        |
| A full calendar month            | The previous full month, lengths may differ         | The same month last year    | 364 days earlier        |
| Month to date                    | The previous month through the same day, or its end | The same dates last year    | 364 days earlier        |
| A full quarter / quarter to date | The previous quarter / its matching days            | The same quarter last year  | 364 days earlier        |
| A full year / year to date       | The previous year / its same dates (= last year)    | The same dates last year    | 364 days earlier        |
| Anything else                    | The equal-length range before                       | Both dates one year earlier | 364 days earlier        |

Position-aligned baselines (previous N days or weeks, same weekdays last year,
quarter to date) need equal day counts. Calendar-aligned ones (last year, a
previous month, quarter or year) may differ in length, and daily overlays leave
gaps for the days the shorter period lacks. February 29 has no exact last-year
date. In URLs, `compare` is the first slot (`previous`, `year`, `weekday`,
`off`; `off` turns both off), `compare2` the second (default `year`; `weekday`
for one day; `previous` when the first is `year`), and `baseline=a|b` picks which
one charts and tables show. **Off** skips every comparison query.

A report hides a slot's period-total changes, and says why, when:

- the selected period has more days without rows at its end than the baseline;
- a position-aligned pair differs in length;
- the baseline begins before the store's first day of data, where the earlier
  days would read as growth from nothing; or
- the selected period includes today in the store's time zone, which may be
  incomplete.

Each slot decides for itself. If the store's history lookup times out, the
report hides changes for both slots because either baseline could be incomplete.
Current totals stay visible even if a comparison query fails. Gaps earlier
in a period do not hide changes. Missing days stay missing, never zero.

Existing reports using `<ReportPage comparisons>` receive a `plan` that
already includes the history check. To start report queries while the check
runs, use `<ReportPage comparisons="deferred">`. This provides `plan` immediately.
Use `planRanges(plan)` for both slots' query dates and `planParams(plan)` for
links and exports. Inside the data region, await
`planWithCoverage` before calling `slotChanges` to decide which changes to show.
This lets the report and the store's first date load together. All stores reads
each store's first date alongside its totals.

Query every period with the same store and dimension filters. Either copy Overview's
`getOverviewReport`, which runs one bounded query per period in parallel, or
compare in one pass as Products, Paid marketing, Geography and All stores do:
group with `periodSql()`, select `PERIOD_COVERAGE`, pass `periodParams()` and
decode with `periodCoverageFields` (`src/lib/data/period-sql.ts`). Its windows
are an OR of bounded ranges, so a partition filter prunes each one; a DATETIME
partition column uses `dateTimeRows(column)`. Show both slots on KPI cards with
`KpiCard deltas={slotDeltas(...)}` (`src/components/patterns/kpi-delta.ts`),
render each slot's table or chart inside `ActiveBaseline`, and pass
`ComparisonCaption switchable={false}` when nothing has a per-slot variant.

Recompute ratios from each period's totals; never average daily ratios.
Percentages are `(current - baseline) / baseline`; zero, negative and missing
baselines have explicit states. Every compared measure declares which way is good
(`Polarity`) beside its definition: `higher` (revenue, orders, units, profit,
MER, sessions), `lower` (refunds as positive amounts) or `neutral` (spend,
discounts). A signed deduction stored as a negative number is `higher`. Pass it
to `kpiDelta()`, and use `changeCell()` for a table's change column.

## Refresh and freshness

**Refresh data** re-reads the current report with the applied filters and skips
the [query cache](#the-query-cache). It does not trigger SourceMedium's
ingestion. Today (Live) also refreshes itself every 62 seconds while its tab is
visible; no other report polls.

Each `DataRegion` shows **Loaded at** after its data loads, including an empty
result, and adds **Some numbers are from** with the oldest time when the query
cache served any of it. Errors get no timestamp. Sample mode says **Sample loaded
at**.

Reports also show **Data freshness unknown**, except Live, which states each
section's status instead. A query time does not say how current the warehouse is,
and neither does `MAX(date)`: the summary relation includes forward-dated rows. A
table's own snapshot time, labeled as such (for example `inventory_snapshot_at`),
is fine.

The app caches no HTML or RSC output. BigQuery may also answer a repeated query
from its [native
cache](https://docs.cloud.google.com/bigquery/docs/cached-results), which Refresh
does not bypass and the logs report as `cache_hit`.

## The query cache

Repeated reads are served from a private cache inside the Warehouse
(`src/lib/data/query-cache.server.ts`), below every loader and after
`requireViewer()` and the fixed-store check. A query opts in with one field:

```ts
cache: CACHE_POLICY.aggregate, // src/lib/data/query-cache.ts
```

No field means the query runs on every request, which is right for anything that
lists individual orders, customers or evidence rows; `pnpm check` fails if
`src/features/orders` sets one.

| Policy          | Fresh | Then, while refreshing | Used by                                                          |
| --------------- | ----- | ---------------------- | ---------------------------------------------------------------- |
| `live`          | 60 s  | never served stale     | Today (Live)                                                     |
| `liveStatus`    | 60 s  | never served stale     | The sidebar's Live check; a missing relation counts as no status |
| `schema`        | 60 m  | up to 1 day            | The metadata capability probe                                    |
| `storeTimeZone` | 60 m  | up to 1 day            | A store's order offset when `dim_stores` has no zone             |
| `catalog`       | 15 m  | up to 1 day            | Metric definitions, field documentation                          |
| `roster`        | 5 m   | up to 1 day            | The store list                                                   |
| `aggregate`     | 5 m   | up to 12 hours         | Period totals, series, rankings and their option lists           |
| `observation`   | 60 s  | up to 12 hours         | Per-store dictionary observations and readiness row checks       |

Past its fresh age and within the second window, a result is served at once while
one background run replaces it. Past both, the request waits for the warehouse.
An older result is never presented as new, and a failed background run leaves the
entry in place and warns later readers. Errors are never stored, a truncated
result is stored only when the query declared `partial`, and results over 256 KiB
are served but not stored. Entries keep BigQuery's wire format, so decoders run
after the cache and decimals stay exact.

The key covers the deployment environment, app, project, datasets, query name,
SQL, typed parameters and bounds, never a viewer or token: every signed-in viewer
of a deployment sees the same data, and the checks on who may see which store run
before the cache. A run does not belong to one caller: one that stops waiting
logs an `app_cache` warning while the run finishes and stores its result.

Memory (per isolate, with single-flight) is always on. The optional
`APP_QUERY_CACHE` KV binding keeps entries across isolate restarts and
locations; see [cloud.md](cloud.md#query-cache). A KV failure logs a warning and
the warehouse answers as before. Every query log line carries `app_request_id`
and `app_cache`; count both to see what the cache saves.

## Metadata

`src/lib/data/catalog.server.ts` reads `dim_data_dictionary` (documented columns
of a relation, for one store) and `dim_semantic_metric_catalog` (SourceMedium's
metric definitions, which have no store column). Both are optional. A metric's
`calculation` is documentation, not runnable SQL.

- **About this data** lists what a report declares in
  `ReportPage sources={[{ relation, scope }]}` and reads that source's field
  documentation when opened, up to 500 fields. Sample mode uses the bundled
  schema snapshot; live mode never substitutes it.
- `bindings` on `ReportPage` are feature-owned. `src/lib/metric-binding.ts`
  compares the reviewed definitions in
  `contracts/dashboard-metrics-v1/definitions.json` with the published catalog
  and reports differences. It never changes SQL, and agreement does not prove
  numerical reconciliation.
- `loadReportMetadata` probes what the metadata dataset offers. Templates and
  Explore your data wait for it; the data status line and sidebar readiness say
  unknown after 2.5 seconds. Permission errors stay errors. Coarse flags and
  dictionary dates do not prove a successful load or a complete period.

## Sample data

With no live configuration the app runs on deterministic fixtures in BigQuery's
wire format (each feature's `sample.ts` and `src/lib/sample/`), labeled **Sample
data** and never mixed with live rows. Sample amounts are USD. Paid marketing and
Overview draw from one sample ad delivery, so their spend agrees there.
[connect.md](connect.md) owns which settings select sample or live mode; a broken
live configuration is an error, never a fallback to samples.

## Creative media

Creatives loads each image straight from the URL in your warehouse
(`ad_creative_image_url`, else `ad_creative_thumbnail_url`), from any https host,
without a referrer. Where `rpt_ad_creative_assets` has the same image for the
store and ad platform, the app shows its `asset_display_image_url` instead:
SourceMedium's copy of a Meta library image at most 1080 pixels on its longest
side, or the image itself where no copy is kept. **Open image** links the
original. A failed image falls back to the thumbnail URL, then to the creative's
text. Ad platforms do not promise how long links last, and browser ad blockers
refuse some (such as `facebook.com/ads/image/`).

A video loads only when played and sends the app's origin under the page's
`Referrer-Policy`. A YouTube link plays muted from `youtube-nocookie.com`, also
only when played. To allow only specific image hosts, narrow `img-src` in
`src/lib/security-headers.ts`; to restrict embeds, add a `frame-src` there that
keeps `https://www.youtube-nocookie.com`.

The image host sees the viewer's IP address, request time and the full image URL,
and may receive cookies the browser permits. `no-referrer` hides the app's URL,
not those details. Warehouse URLs may carry tracking identifiers, so opening
Creatives can reveal activity to an ad platform or image host. Use this only when
that is acceptable to your team. To block external image requests, set `img-src`
to `'self' data:`; cards then show their text. Never put app credentials in image
URLs.
