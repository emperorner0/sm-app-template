# Reports

What each view shows, what it reads and what it needs. Code owns the details:
each view is a folder in `src/features`, and the operations views share
`src/features/commerce`. Query rules, the relation list and comparison rules are
in [data.md](data.md). A view whose source has nothing for the store moves under
**Needs data** in the sidebar.

## Overview

Reads `rpt_executive_summary_daily`. Net revenue is `SUM(order_net_revenue)`,
revenue per summary order is net revenue divided by summary orders, and MER is
net revenue divided by ad spend. These implement the catalog's Executive Summary
metrics (`order_net_revenue_summary`, `order_count_summary`,
`total_ad_spend_summary`), which is not an independent reconciliation. Orders are
published summary measures, so do not present revenue per order as valid-order
AOV. The Looker template may open on `online_dtc`; match its channel before
comparing.

- **Performance trends** shows each KPI daily or cumulative. Cumulative ratios
  divide the running totals, and a missing date leaves the rest of that series
  unknown.
- **Biggest changes**, with a comparison on, ranks the largest daily revenue
  changes across matched dates. It describes dates, not causes.
- **New vs repeat purchases** sums the `new_customer_*` and `repeat_customer_*`
  order measures. They are not customer counts, and the two groups need not add
  to the headline.
- **Revenue and deductions** shows gross revenue, discounts and refunds with
  their published signs. Any gap to net revenue is an **Unreconciled
  difference**, not an invented category. Summary dates do not say when a refund
  was issued.
- **Daily summary and downloads** offers day, week (from Monday) or month rows
  (`?grain=`), with full-period totals and partial edge dates labeled. CSV rows
  are `row_type=period` followed by one `row_type=total`; filter on it before
  summing. **Download JSON with context** (`/overview/export.json`) adds filters,
  sources, time zone, currency and query times.

## Today (Live)

Today so far in each store's local day, rebuilt every hour. Figures are
provisional until the day is final: sales keep Shopify's checkout tax treatment,
and refunds and edits settle in the daily reports. It reads
`rpt_live_executive_summary_hourly` through SourceMedium's reader contract in
`contracts/live-hourly-v1` (`src/features/live/sql.ts` binds it), which owns
each metric's formula, state and comparison; the page chooses the cards and
their short labels.

The page leads with **today so far**: one chart of a metric's running total by
local hour against the comparison day's, with today's value and change set large
over it. It opens on gross after discounts; its menu offers every metric Live
has by hour. Each section below is a strip of compact cards; a card with hourly
values carries a sparkline that opens its metric in the lead chart.

| Section     | Shows                                                                                                                              | Needs connected in SourceMedium    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Sales       | Orders, new and repeat customer orders, average order value, gross checkout sales, discounts                                       | Shopify                            |
| Sessions    | Sessions                                                                                                                           | GA4 BigQuery Export or Audiense    |
| Advertising | Spend, **Provisional MER** (gross after discounts divided by ad spend), impressions, clicks, click-through rate and cost per click | Meta Ads, Google Ads or TikTok Ads |

Every section compares with the same hours yesterday or on the same weekday last
week, once the section is ready: sales as the daily build settled them (Live's
own until it has), ads and sessions from the same hourly sources. **About these
numbers**, once per page, says when each store's numbers were built and
captured. A store's numbers show as delayed when its last
build is more than three hours old. The sales channel filter narrows sales only;
sessions and ads ignore it. **All stores** (`?scope=all`) shows one block per
store with no totals, and names the stores that have no Live. Live queries are
cached for at most 60 seconds, never across a build, and the page refreshes
itself. It has no date range or download.

## Performance tables

Business performance (`rpt_executive_summary_daily`) has three metric groups:
revenue and orders, marketing efficiency, and new and repeat purchases. Platform
performance (`rpt_ad_performance_daily`) compares ad platforms, with one
platform's detail or all combined. Both offer day, week or month rows over up to
a year, comparisons and CSV.

## All stores

`/stores` lists every store in the store list, including those without rows, with
net revenue, orders and ad spend from the daily summary. Each row uses its own
currency and its own comparison coverage; money is never totaled or ranked across
stores. Explicit dates are the same calendar dates in each store's local time.
The `store` URL parameter only sets the default dates and the way back. A
fixed-store deployment hides this view.

## Paid marketing

Reads `rpt_ad_performance_daily`. CPC is spend divided by clicks, and platform
ROAS is platform-reported revenue divided by spend. Every ratio divides period
sums. Platform attribution can overlap, so these are not blended MER or
incremental revenue.

- **Spend breakdown** ranks ad platforms, campaigns, campaign types or tactics
  (`?breakdown=`), top 10, with spend in the selected period. Shares use all
  spend; a zero total or negative spend hides them.
- The movement groups match campaigns by platform and campaign ID against the
  first comparison, by whether spend and ROAS rose or fell. A campaign needs
  spend and a ROAS in both periods.
- The campaign list and CSV hold up to 200 campaigns by spend; a cut CSV is
  marked `export_truncated` and named `-partial-`.

### Advertising name filters

Paid marketing and Creatives filter by campaign, ad set or group, and ad name:
Contains, Does not contain, Equals or Starts with, ignoring case and matching
punctuation literally. Values in one rule are OR, separate rules are AND, and a
missing name matches no rule. Rules live in the `names` URL parameter (up to 5
rules of 10 values, 4,000 characters encoded) and apply to delivery rows before
aggregation, including comparisons and CSV. **Matching names** lists up to 50
combinations and does not limit totals. No naming taxonomy is inferred.

## Creatives

Reads `rpt_ad_performance_daily` for results and `rpt_ad_creative_assets` for the
asset inventory. See [creative media](data.md#creative-media) for what loads in
the browser.

- KPIs, spend and results by format, and spend by launch week come from one query
  over every creative in scope, never from the bounded list. Spend without a
  creative ID is named, not counted.
- A creative's first spend is its first day with spend on its ad platform, on any
  campaign, from 365 days before the range (`LAUNCH_LOOKBACK_DAYS`). One already
  spending on the first of those days reads as running for over a year, never as
  launched. New creatives are not compared with an earlier period.
- `?view=returns` (performance cards, the default), `delivery` or `table`. The
  list holds the top 48. Minimum spend and conversions apply after aggregation
  and shape only the list. Up to four creatives can be compared.
- **Open ad** appears only for an HTTPS URL on a known platform host
  (`POST_HOSTS` in `creatives/rows.ts`); URLs are never built from IDs.
- **Browse creative assets** lists current inventory as one card per creative
  (its media, copy and destinations), 12 creatives per page and up to 30 distinct
  assets each in the platform's order, including creatives without delivery in the
  selected dates. An asset repeated across the creative's ads shows once, and one
  published without its text or media shows its ID. While that view is open the
  sidebar lists **Creative assets** under Creatives (`subpages` in
  `app.config.ts`), and **Creatives** returns to performance. Spend and ROAS come
  only from the daily performance table.

Platform models, attribution windows and conversion events are unknown unless you
verify them.

## Products

Groups valid-order lines from `obt_order_lines` by product or variant, with the
source system in the key; lines without a product stay as a named group. Shows
net revenue, net units and product gross profit (net revenue minus product cost,
not after shipping, fulfillment or fees). It also ranks by refund amount or
refunded units, shown as positive deductions; the refund rate is refunded units
divided by originally ordered units, and changes when later refunds arrive.

Ranking by profit shows cost coverage, counting lines with no published cost
apart from lines with a zero cost. Rankings are by largest value, in the selected
period only, or in the comparison only. The table pages 50 rows up to 500
matches, search matches a title or an exact product, variant or SKU ID without
changing totals, and a cut CSV is marked. Thumbnails come from
`dim_product_variants` and never affect ranking or totals.

## Retention

Reads the cohort report: twelve acquisition months through `?as_of=YYYY-MM` (the
last completed month by default), for one acquisition sales channel (`?channel=`)
and one dimension/value slice. The default slice is all acquisition orders;
**Segment cohorts by** first-order type, discount code, source/medium, campaign
or survey attribution. Month 0 is the acquisition calendar month, not 30 days.

- Monthly retention: that month's purchasing customers divided by cohort size. It
  is not subscription survival.
- Purchased a second time: `cumulative_second_order_count` divided by cohort size.
- LTR and LTV: cumulative net revenue, or gross profit, divided by cohort size.
  Missing costs overstate LTV, and no CAC or payback claim is made.

`?age=1|3|6|9` compares cohorts at one age, `?measure=` sets the matrix and
`?cohorts=recent|earliest` picks six curves. Unelapsed months are blank, missing
values say **No data**, and nothing is averaged across cohorts, stores or
channels. Source values are FLOAT64, so per-customer ratios are approximate. See
the [published cohort
schema](https://sourcemedium.com/docs/data-activation/data-tables/sm_transformed_v2/rpt_cohort_ltv_by_first_valid_purchase_attribute_no_product_filters).

## Geography

Valid orders from `obt_orders` by shipping country and state, which is neither
customer residence nor ad delivery. `?date_basis=processed` uses the processed
time, falling back to created; `created` uses the created time. Totals cover
every order; the table holds up to 500 destinations plus a remainder, with unknown
and unmapped places kept. No ROAS or AOV. `/geography/export` downloads raw
values with an independent total. Maps are local Natural Earth paths for the world
and US states; provenance is in the feature's `assets/provenance.json`, and
`scripts/build-geography-maps.py` rebuilds them.

## Orders

Lists `obt_orders` newest first by processed time, 25 per page, searchable by
order number or ID. It opens on valid orders; `?population=all` adds drafts,
exchanged, excluded and other orders. **Why attributed here?** reads up to 100
rows from `fct_order_attribution_signals` on request. Priority 1 is the published
winner; a missing or multiple winner is shown as such. Above the evidence,
**Order source** (that winner) and **Journey credit** (the `mta_first_touch` and
`mta_last_touch` rows: the first and last creditable marketing-channel touches)
sit side by side; they can differ. When every row was read and none is an MTA
touch, Journey credit says the models credit no marketing channel: the order has
no tracked journey, or none of its touches is a creditable channel touch.
Order queries are never cached.

## Operations reports

Sections are grouped as **Right now**, **Selected period** and **Signup cohorts**;
only the selected-period group follows the date picker. The fulfillment, customer
service and inventory worklists filter and search every open record on the
server, then list the first 100 matches with the match count. An order opens in
the Shopify admin (`order_admin_url`), a ticket in its help desk (`ticket_url`)
and a SKU as its stock at every location.

**Ages and targets.** Age runs from creation; a missing or future creation time
is **Age unknown**. A median that includes unfinished records counts each at its
age so far, measured to the latest time the store's records show, so it is a
lower bound while any record runs. A share within target counts only records whose
target has passed by then, finished or not, so it does not move as records finish.
The targets are shipping within 48 hours and a first reply within 24 hours
(`TARGET_HOURS`).

Backlog history is one observation per UTC date, starting on the first observed
day; a missing observation stays blank.

## Fulfillment

- **Open orders**: unfulfilled or partially fulfilled with units left to fulfill
  or an unknown count, oldest first, and their age bands.
- **Backlog by day** (`rpt_fulfillment_backlog_daily`): Shopify header statuses
  for uncancelled, non-test orders.
- **Fulfillment and delivery times** (`rpt_shopify_order_fulfillment`), by order
  creation week: median hours to first shipment, median transit hours of that
  shipment, and the share shipped within 48 hours.

## Customer service

Tickets come from the Gorgias and Richpanel help desks. Spam never counts.

- **Open tickets**, oldest first, and their age bands; tickets received by
  creation date; tickets closed by close date, with the count of closed tickets
  that have no close time.
- **Open tickets by day** is blank on a day when a help desk seen in the period
  has no observation.
- **Resolution and satisfaction** by help desk, team and channel. Median
  resolution covers tickets with a public agent message between creation and
  close, so auto-closes do not set the pace. Single-message closures count one
  message in total, including tickets with no agent response.
- **First reply**: customer-opened tickets created in the period, to the first
  public agent message. A ticket closed without one leaves the median.
  Richpanel marks all messages public, and Gorgias can default missing
  visibility to public.

## Inventory

Stock counts positions eligible for the default total where a source classifies
its locations, and quantity-eligible positions otherwise. **Latest observation**
is the snapshot time, not warehouse freshness.

- Stock summary, lowest available stock by item and location, and units by
  location.
- **Days of cover**: available units against the last 28 completed days of
  valid-order sales through the sources that hold that stock; other sources'
  units show beside it.
- **Upcoming renewals**: units due in the next 30 days against available stock.

## Subscriptions

The standardized subscription feed covers Recharge, Skio and Medusa; Stay AI is
absent from it. Counts use the provider's grain, so Recharge bundle components can
each count as a subscription. Payment reports use Recharge charges. Cancellation
reasons can be missing, and a save rate needs recorded cancellation-flow entries
and outcomes.

- Right now: monthly run rate by currency and provider, with unknown run rates
  and excluded bundle components counted. Payment recovery is shown for Recharge
  and Skio; recovery inside active MRR is already in the total. Upcoming charges
  (30 days) and failed charges, 50 listed per status with full totals.
- Selected period: daily subscription and subscriber movement (opening
  subscriptions are the previous day's close; pauses and returns can move a
  balance without a start or an ending), why subscriptions ended, collected
  revenue net of refunds, and recently created subscriptions.
- Signup cohorts: subscriber retention by signup month, first paid renewal within
  90 days, and 90-day net revenue per subscriber (Recharge).

## Order journeys

`/attribution` (the URL keeps its earlier name) covers journeys, order evidence
and all-order coverage. Model credit by channel and ad performance are on
[Multi-touch attribution](#multi-touch-attribution).

It uses three populations, named the same on the cards and in About this data:

- **All orders** (the **All orders** section): every valid order
  (`is_order_sm_valid`) from every sales channel, with or without a signal. Valid
  leaves out orders on sales channels outside the counted list, orders whose
  payment status is missing, voided, cancelled, uncollectible, draft or refunded,
  fraud or declined cancellations, and $0 orders when the store excludes them;
  both cards' definitions say so. One primary label, No signals, and
  Missing or conflicting primary channel add up to it; Placeholder labels
  (`(none)`, `(other)`) are part of One primary label.
- **Online orders**: valid Online DTC orders (`ONLINE_DTC_ORDER_SQL`) by local processed date. Missing and
  incomplete journeys stay in its coverage cards.
- **Orders with credit under every model**: online orders with one purchase event
  and one full unit of named channel credit under first touch, linear and last
  touch. Channel roles, timing and paths count only these. Each model allocates
  the same order, so adding the columns triple counts it.

**Trace the orders whose first and last channels differ**, under the cards,
narrows the evidence table to those orders by path (first and last channel),
the same count as **Different first and last**. Orders with no channel credit
stay out of it. Each path keeps its **View evidence** link, and the choice is in
the URL (`paths=changed`) without reloading data.

Journeys come from an experimental model, and the section says so when yours does
not publish it.

## Multi-touch attribution

This report, [Order journeys](#order-journeys) and Attribution health share the
**Attribution** sidebar group and read the same journey and ad tables, so each
names the others in a **Related** row under its title, with a few words on what
each answers (`src/lib/attribution-reports.ts`): Order journeys is order coverage
and each channel's role in a journey; Attribution health is whether attribution
can credit what was tracked, and why not; this one is model credit by any of six
dimensions. The Related link between this report and Attribution health carries
the current breakdown (`dimension`), and Attribution health marks that row in
**What attribution can credit**. Neither link carries the minimum, and Order
journeys has no such breakdown.

`/multi-touch-attribution` and `/attribution-health` start with valid Online DTC
orders processed in the selected period. Both use purchases in the same date
range from `obt_purchase_journeys_with_mta_models`. Model revenue comes from the
purchase journey. Health and Compare show net revenue from `obt_orders`, including
orders with no journey. Ad spend and **Ad creatives** use touch dates and stay
independent of order filters.

`/attribution-health` (in `src/features/mta/health-page.tsx`) asks whether
attribution can work with what was tracked. Every count is of one population:
valid Online DTC orders by processed date (`ONLINE_DTC_ORDER_SQL` on `obt_orders`,
the population Order journeys counts), each joined to its tracked purchase
journey by order key. Revenue is the order's net revenue, so an untracked order
has revenue too. An order is creditable to a channel when the journeys table marks
its purchase attributable by marketing channel
(`sm_is_purchase_attributable_by.marketing_channels`), the same count as that row
of the coverage table.

**Filters** (`src/features/mta/scope-controls.tsx`) chooses the orders and lists
the choices in force while it is closed. The two reports carry them between
them. Subscription renewals (a repeat order that is a recurring subscription
order, Order journeys' **Repeat recurring**; an order missing either field is
not one) are left out by default, because on a subscription store they are most
orders and usually record only the purchase. Attribution health names how many it
left out and offers to include them (`renewals=include`). Choosing Recurring
includes them. Purchase sequence, subscription type, mixed carts and survey
answers are independent. The text filters match part of the survey answer,
referral domain or order landing page. Inspect or exclude `(none) / (none)`,
`(direct) / (none)` and campaign `(not set)` on the order; a campaign can overlap
either source / medium, so **Exclude all three** (Multi-touch attribution only)
removes an order once. A choice that would contradict another clears it, and a
section with nothing to show offers to reset the order filters before it offers
wider dates.

**Compare order sources** compares the single priority-1 marketing channel in
`fct_order_attribution_signals` with the channel that received last-touch credit.
The first touch provides context. Each order counts in the first group that
applies:

- **No journey credit**: the journey has no single credited last touch; it is
  missing, incomplete or conflicting.
- **No clear order source**: the winner is missing or ambiguous, or names no
  channel: `(none)`, a direct visit, or `(other)`, a tag no channel rule matched.
- **Same channel**: the two match.
- **Order source the models don't credit**: they differ, and no journey in the
  selected dates, whatever the order filters, credits the order source with a
  last touch, so the two could not have matched. Brand search, email and survey
  answers usually fall here. The rule reads the journeys; it holds no channel
  list.
- **Different channel**: they differ, and the models credit both.

Each group shows its full count and net revenue with up to 25 recent examples.
Selecting a Health reason also shows up to 25 orders with a next step. The visit
example shows one unmatched tag or excluded channel alongside the order's own
source and medium. Open a live order to read **Why attributed here?**.

- **Orders tracked**, **With a visit before purchase** (a tracked journey with
  any row besides the purchase) and **Creditable to a channel** are shares of
  the orders. These three and order revenue compare with the selected comparison
  periods; higher shares are better, revenue is neutral. Order revenue compares
  when the orders reach the end of both periods. The shares also need tracked
  orders to reach it, so when tracking stopped they show no change and say how
  many days have no tracked orders. A share's change is in percentage points
  (40% to 50% is +10.00 pts), on the card and in its details.
- **Tracked orders by day**: one line per tracking source (the top seven and
  the rest as one when there are more than eight). A source with none on a day
  others have is 0; a day with none at all is a gap. The journeys table keeps one
  source per order, the most complete journey when several tools recorded the
  purchase, so a source can fall because another recorded more.
- **What attribution can credit**: per breakdown, the share of orders it can
  credit, with those orders and their revenue. An order can count in several
  rows. Each row opens that breakdown on Multi-touch attribution.
- **Why orders cannot be credited to a channel**: every order not creditable
  falls in the first reason that applies, and the reasons are listed in two
  tables. **Worth checking** can point to a tracking or tagging problem: no
  tracked journey; no qualifying visit (the purchase, and no visit before it the
  models can read); tagged (a UTM source or medium, or a referrer) but no channel
  rule matched (`(other)`); or only untagged visits. **Not credited by design**
  is how the channel models work: email or SMS with no creditable channel touch
  (valid for the all-channels rule, `is_valid_touch.marketing_channel_all`, but
  not the non-brand rule), or a visit from a channel the models never credit,
  such as brand search. An order that fits several reasons counts under the
  first, so its later tags are not listed. Tags compare trimmed and lower-cased,
  and an empty or `(not set)` value is no tag. The reasons and the creditable
  orders add up to the orders, and so does their revenue. Beneath, **Tags
  behind** each of the two tagged reasons lists its tags (source / medium, or the
  referrer when the touch had no UTM, spelled as most often recorded) with their
  orders and revenue, the 25 with the most orders and how many there are. An
  order with several tags is under each. **Ask SourceMedium to review these
  tags** is a request to copy listing the unmatched UTM tags; referrers are left
  out, since they are often post-purchase or subscription apps. It sends nothing.
- **Tracking sources**: orders, revenue and each source's shares with a visit
  before purchase and creditable, then one row for orders with no tracked journey.
- **Ad spend attribution can see** (its own section, gated on the ad table; order
  filters do not apply): Online DTC spend from
  `rpt_ad_attribution_performance_daily` by `waterfall_level`, and the share on
  rows whose first-touch, linear or last-touch conversions, summed per platform
  and ad, ad group or campaign over the dates, are above zero. The table gives
  brand campaigns and spend reported only by channel no credit, so both are in the
  total and never in the share.

**Break down by** and the minimum below it (**Channels involved**, **Campaigns
involved** and so on, named for the breakdown), on Credit by model, choose the
creditable purchases: those the dimension can credit, with a single purchase
event, that touched at least that many distinct values. **Credit by model**, its
depth table and **Days to conversion** all count that one population, so their
purchases agree. A purchase that involved one value (one channel, say) usually
gives it the same credit in every model. **Models can differ** counts the
purchases that involved two or more, and those whose last touch credits another
value than the first: last touch also credits an ad, ad group or campaign
through visits that the other two models and the distinct counts leave out, such
as brand search. **First to last change** is last-touch revenue less first-touch
revenue: above zero, the row closes more than it opens. Campaign, ad group and
ad credit a touch only when it matches an ID the ad platforms report. Each model
divides the same revenue, so do not add the columns. Purchases that only such a
last touch reaches are left out here, so last-touch totals can be lower than
**Ad creatives**, which keeps them. Linear credit and platform revenue are
FLOAT64. Lists show up to 100 values; above that, they show the first 99 and sum
the rest into one row.

**Ad creatives** covers Online DTC ad spend outside brand campaigns and lists
the 200 ads with the most spend, each with its most recent campaign name so ads
that share a name can be told apart. Its totals and ROAS cover every ad and
**Not matched to a specific ad**, a row pinned under the list: credit for visits
matched only to a campaign or ad group, and spend the platform reports above the
ad. The table holds no credit for a visit that matches none of the three. That
row has no ROAS of its own, because most of the spend behind its credit is on
the ads listed. Platform revenue is what the ad platform reports with its own
window, so it is shown beside the models, not compared with them. Its credit
includes subscription renewals and is dated by the touch, so a touch's credit
keeps growing while later purchases arrive within the attribution window (120
days by default); when the dates end inside that window the section says ROAS
may still grow. Each ad's name opens its current assets on Creatives
(`view=assets&ad=<ad_id>&back=mta`), whose Back link returns to this report with
its breakdown. Back is chosen from a fixed list, never a path from the URL.

## Templates and Explore your data

**Templates** (`/templates`) are a destination view plus fixed URL parameters
(`src/features/templates/presets.ts`); they add no query. A template whose view is
not in `nav` is not offered, and the store comparison needs more than one store.
Readiness comes from the data dictionary: **Required data available**,
**Limited**, **Unavailable** or **Availability unknown**. It does not check rows
within a period. The IDs match the Metabase template's Start here list; keep the
two in step.

**Explore your data** (`/data`) lists each published metric once, folding aliases
into the preferred name; a name with two definitions is listed for review, not
shown. **View in report** uses `nav[].metrics`, and **Use in Vibe code** passes
the name and definition, never values. **Fields** lists the dictionary and **Data
health** shows what it publishes per source.

## Sales channel and ad platform filters

Overview, Performance tables, Products, Geography and Orders filter by sales
channel (`?sales_channel=`). Retention picks one acquisition channel and Today
(Live) has its own filter. Paid marketing and Creatives filter by ad platform
(`?channel=`). The default is every valid channel, except on Retention, which
shows one. `defaultSalesChannels` in `app.config.ts` (empty by default) narrows
Overview, Performance tables, Products and Geography; choosing All writes an
explicit empty `sales_channel=` so the default cannot reapply.

## Filter controls

All of a report's controls belong to one GET form, `report-filters`, which
`FilterBar` owns. Inputs rendered outside it use `REPORT_FILTER_FORM_ID`; never
add a second form or hidden copies. A choice (`SelectFilter`) applies when it
changes and changes only its own URL keys; typed fields sit inside
`TypedFilters` with their own button; channel checkboxes apply with **Apply
channels** and dates with **Apply**. Filter-option loaders use `DataRegion
timestamp={false}`.

## Downloads

Overview, Performance tables, Paid marketing, Products and Geography export CSV.
A download applies the page's store, dates and filters behind the same viewer
guard, returns HTTP 400 for dates the page would refuse, keeps raw values (ratios
numeric, CTR as a fraction), escapes spreadsheet formulas and is `private,
no-store`. Import large amounts and IDs as text, and treat a CSV as data: saving
it again from a spreadsheet can remove the formula escaping. To add one, copy
`paid-marketing/download.ts` and its route: wrap it in `csvExport()`, use
`csvResponse()`, mark numeric columns and keep the route under the view's folder.
