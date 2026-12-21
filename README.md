# SourceMedium App Starter

## Start with a working dashboard. Make it yours.

Fifteen commerce reports for your SourceMedium warehouse, ready to run, with every
number linked to its published definition, its supporting records, and what the
data can and cannot tell you. Use Codex or Claude Code to change a metric,
rework a view, or build your next report. The app and its source code are yours.

**[Run it locally](#run-it-locally)** ·
[See the reports](#reports) ·
[Open the demo](https://app-demo.sourcemedium.app)

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/overview-dark.jpg">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/overview-light.jpg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/reel-dark.webp">
  <img alt="A short tour of the app: see which ads earn their spend and how customers come back by cohort, then point at a card, ask your coding agent for a change, and see the new number appear on the Overview." src="docs/images/reel-light.webp" width="1440">
</picture>

_The tour and screenshots use the starter's sample data._

## Use it hosted

SourceMedium hosts this app for every active workspace that has an Admin or
Editor, once the warehouse has delivered data. Open **Dashboards** and sign in
with SourceMedium; there is nothing to install. If the app is not there yet,
choose **Set up** on **Reporting App**.

To change it, choose **Customize the code** and connect your own copy on GitHub.
Every push builds a private preview, and an Admin or Editor publishes it. See
[the hosted app guide](docs/managed.md).

## What you get

- **Reports that lead with the numbers.** Four primary metrics against the
  periods you compare, one large trend you switch without a new query, and
  the biggest changes by sales channel, all on one screen.
- **Sales by geography.** Valid-order revenue by shipping country and U.S.
  state on bundled, public-domain maps. No tiles, no map API keys, no
  geocoding. Every map group reconciles to an independently queried total.
- **Every number explains itself.** "About this number" on cards, charts, and
  table columns shows the published SourceMedium definition, the exact
  calculation, population, date basis, currency, and attribution behind it.
- **Attribution you can inspect.** Open any order and ask "Why attributed
  here?" to see the published winning source, its rank, and the supporting
  evidence, without raw click IDs or survey text.
- **Honest data status.** One quiet line under the filters says what the
  warehouse actually published, with the evidence a click away, and never
  infers "all current" from a recent record date.
- **Creative analytics.** Every ad platform's creatives with thumbnails,
  format and first spend, each compared with itself in the comparison period;
  how concentrated spend is, what new creatives took, and how each format
  returned. Compare two to four creatives side by side at identical scope.
- **Explore your data.** Every published metric in one searchable list,
  grouped by SourceMedium's categories, with a plain-English drawer, a link to
  the report that shows it, and a hand-off to the coding-agent composer; field
  documentation and source availability sit beside it, served from the same
  adapter the reports use.
- **Templates.** Starting points for common questions, such as what changed
  last week or which products lost gross profit. Each opens its report already
  set up, and says whether this store's data can answer it.
- **Two comparisons at once.** Every headline number compares with the previous
  period and the same period last year, aware of what the range is: a full
  month against the previous month, a rolling week against the week before, a
  single day against the same weekday last week and last year. Green and red
  follow whether more is better for that number, so rising refunds read red.
- **A query cache.** Repeated reads are served from a private cache inside the
  app, in memory and optionally in Cloudflare KV. A result is reused as is for
  minutes, then shown for up to 12 hours (a day for settings such as the store
  list), labeled with when it was queried, while one background run replaces
  it. A Refresh button bypasses the cache.
- **Today so far.** A provisional view of today's sales, sessions and ad spend,
  paced against the same hours yesterday or last week, where the store's live feeds are connected.
- **Exports with context.** CSV downloads keep raw values. Overview also
  downloads JSON with the filters, timezone, currency verification, metric
  identities, and limitations from the same request.

## Run it locally

Sample data needs no account. Use Node.js 24 (24.22 or later; 22.23+ and 26.12+
also work) and pnpm 10.34.5.

```sh
git clone https://github.com/source-medium/sm-app-template.git my-data-app
cd my-data-app
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://127.0.0.1:3000**. Sample data works immediately, with no credentials,
database setup, or AI API key. To see your own data, run `pnpm signin` if
SourceMedium hosts your app ([local development](docs/managed.md#local-development)),
or [connect your own copy](docs/connect.md).

## Reports

Open **Templates** and switch stores to see how reports respond to data availability. Sample Store A has all feeds. Sample Store B lacks subscriptions and fulfillment. Sample Store C has no published report data, so every store report appears under **Needs data**, with one link to connect a data source. **All stores** checks coverage across the workspace.

Store selection travels between reports, and report filters live in shareable
URLs. Period comparisons, CSV exports where available, chart-to-table views,
and light and dark modes are already in place.

**Share** copies a link that pins the exact dates, or saves the view in your
browser, where the sidebar lists it under **Saved views**, including rolling date
presets and chart choices. It saves applied filters, not unfinished edits or
warehouse results. Appearance (light, dark or system) is at the foot of the sidebar.
Every report keeps its own filters under one **Filters** button that says what
is applied.

| Report                      | Start with this question                                                             |
| --------------------------- | ------------------------------------------------------------------------------------ |
| **Overview**                | How did revenue, orders, and spend change, and which channels moved?                 |
| **Today (Live)**            | How is today going so far, against the same hours yesterday or last week?            |
| **Performance tables**      | How do business metrics and platform totals compare by day, week or month?           |
| **All stores**              | Which stores are growing, and which need a look?                                     |
| **Paid marketing**          | Where is spend going, and what returns do platforms report?                          |
| **Creatives**               | Which ads are delivering, at what cost, and how do they compare side by side?        |
| **Products**                | Which products and variants drive sales, and which gained or declined?               |
| **Retention**               | How do customers from each cohort return over time?                                  |
| **Geography**               | Where are valid-order sales happening, and which shipping destinations are changing? |
| **Orders**                  | What happened with a particular order, and why was it attributed where it was?       |
| **Subscriptions**           | How are active subscriptions, starts and cancellations changing?                     |
| **Inventory**               | Which items have the least stock, and where are the remaining units?                 |
| **Customer service**        | When do tickets arrive, and which open tickets are oldest?                           |
| **Order journeys**          | Which channels start and finish orders, and which orders have no primary channel?    |
| **Multi-touch attribution** | How does each attribution model credit your channels, campaigns and ads?             |
| **Attribution health**      | Which orders can attribution credit, and why not the rest?                           |
| **Fulfillment**             | Which outstanding Shopify orders have been waiting longest?                          |
| **Explore your data**       | What do these metrics mean, where do they appear, and which evidence is available?   |
| **Templates**               | Which report answers a common question, and is it ready for this store?              |

[What each report counts](docs/reports.md) covers the sources it needs, its
populations and date bases, and its known limits.

### Where sales are happening

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/geography-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/geography-light.jpg">
  <img alt="Sales by geography: valid-order net revenue and order totals, a world map shaded by valid orders, and a ranked table of shipping destinations that reconciles to an independent total." src="docs/images/geography-light.jpg" width="1440">
</picture>

Select a country to see its regions, or a U.S. state to see its orders. The
table offers the same selection by keyboard, mobile stays table-first with an
optional map, and map geometry loads only on this page. Unknown and unmapped
destinations stay visible, and mapped-order coverage is shown against the same
population as the total.

### Every number explains itself

<img src="docs/images/about-number.jpg" width="1440" alt="The net revenue trend chart with About this number open: canonical identity, the published definition, the report's calculation, its source table and grain.">

Definitions come from your warehouse's published semantic metric catalog, with
the report's own population, filters, and date basis stated beside them. A
report-specific calculation says so. If a published definition changes, the
status strip raises a finding for maintainer review instead of silently
changing a number.

<p>
  <img src="docs/images/attribution.jpg" width="300" alt="Why attributed here? for one order: the published primary winner with its rank, marketing channel, canonical source and medium, and inference method, then contextual survey evidence listed separately.">
  <img src="docs/images/data.jpg" width="640" alt="Explore your data, searching for revenue with the Order Net Revenue drawer open: its plain-language definition, unit and source, View in Geography, Use in Vibe code, and technical details with the canonical name, calculation, published filter, time basis and grains.">
</p>

### Compare creatives side by side

Open **Creatives** and choose **Compare creative** on two to four ads. The
selection tray shows which ads you picked. When titles match, look for the
platform, format, start date or creative ID. Choose **View comparison** to see
spend, conversions and platform ROAS for the same store, dates and filters.
Choose **Preview** to enlarge the media and browse any additional images or video.

<img src="docs/images/creatives-compare.jpg" width="1084" alt="Two sample ads compared side by side. Each column shows the ad preview above its spend, conversions, cost per conversion, platform ROAS, platform revenue, impressions and CTR.">

The gallery ranks ads with a creative ID. Spend reported only against a campaign
or affiliate still counts in **Paid marketing**. Use **Performance summary** to
see creative totals and breakdowns by format and launch week.

[Try the DemoCo gallery](https://app-demo.sourcemedium.app/creatives?store=democo) · [See the phone and desktop walkthrough](https://sourcemedium.com/docs/onboarding/analytics-tools/reporting-app-hosted-by-sourcemedium#compare-ad-creatives)

<details>
<summary><strong>Compare stores, then drill into one</strong></summary>

Search by store name, domain, brand, or ID. Names and available logos come from
your warehouse; missing names fall back to a domain or store ID. **All stores**
keeps each store's currency visible and avoids combining totals across currencies.

![All stores with the searchable store picker open, brand groups, store domains, and separate performance rows.](docs/images/stores.jpg)

</details>

<details>
<summary><strong>Use the naming conventions you already have</strong></summary>

Filter campaign, ad set, or ad names by text such as `[retargeting]`. Combine
contains, does not contain, equals, and starts with rules, then inspect matching
names. Your text is treated literally, with no tag taxonomy to configure.

![Creative Performance filtered to campaign names containing “[retargeting]”: the rule, minimum spend and conversion thresholds, the names it matched and the summary for those ads.](docs/images/creatives.jpg)

Filters travel with the report link. Creative metrics reflect the matching
ad delivery, including when one creative appears in several campaigns.

</details>

<details>
<summary><strong>Follow retention and lifetime value by cohort</strong></summary>

Compare cohorts at the same age, filter acquisition channels, and switch the
matrix between retention, repeat purchase, revenue, and gross profit measures.
Ages that are not yet observable are marked distinctly from months with no data.

![Monthly retention for twelve acquisition cohorts, using synthetic sample data.](docs/images/retention.jpg)

</details>

Each view owns its queries, sample data, and presentation. Copy the closest one
or [remove the examples](docs/removing-the-example.md). Change your name, logo,
and navigation in [`app.config.ts`](app.config.ts), and your colors and fonts in
[`src/styles/tokens.css`](src/styles/tokens.css).

The sidebar links to the original template's documentation and GitHub repository.
Its SourceMedium attribution uses the official mark; hide it with
`showSourceMediumAttribution` in `app.config.ts`. Store logos come from `dim_stores`
and appear in the picker and All stores table. Product photos come from
`dim_product_variants.primary_product_image_url`, loaded separately for the ranked products.
Missing or expired images keep their labels and values visible.

Sample mode uses fictional store marks and three AI-generated catalog photos in
[`public/sample-products`](public/sample-products). The built-in image tool's
[prompts](docs/images/sample-product-prompts.json) are retained with the assets.
Live reports always use warehouse images. SourceMedium's public demo also shows
the photographed colorways there and the campaign photos and videos in
`public/sample-creatives`, listed in
[`contracts/demo-media-v1`](contracts/demo-media-v1/media.json).

## Built to be trusted

- **Numbers are exact.** Decimals stay exact through aggregation and export.
  Ratios divide aggregated numerators and denominators, never averaged daily
  ratios. Missing is never shown as zero, and fractional attributed conversions
  stay fractional.
- **Populations stay distinct.** Executive Summary orders are not valid-order
  counts, revenue per order is not AOV, and platform ROAS is not store marketing
  efficiency. Every number's definition says which one you are looking at.
- **Scope travels, and nothing is dropped silently.** Drill-downs carry store,
  dates, population, date basis, and compatible filters, and explain any
  transition they cannot preserve.
- **Access is enforced everywhere.** Every data function, route handler, and
  export checks the viewer and the store scope. SQL is written by developers and
  parameterized; browser input never becomes an identifier.
- **Private by default.** Pages are `private, no-store`, queries run on the
  server, and nothing sensitive reaches telemetry or agent prompts.

## Make it yours

Pick **Vibe code**, choose a card or the whole page, and describe the change.
Copy the prepared prompt into Codex or Claude Code. It includes the selected
element, page and applied filters. Your agent edits the repository; you review
the result in a preview before publishing. The panel prepares context for an
agent working in your repository; it does not run one inside the dashboard. See
[more things to ask](docs/prompts.md).

<img src="docs/images/vibe-code.jpg" width="448" alt="The Vibe code panel with a request to add new-customer revenue beside Orders, targeting the Overview page with its store and dates.">

## Host it yourself

Run your own copy on your own Cloudflare account. Create a key in SourceMedium
under **Dashboards**: on the Reporting App, choose **Host it yourself**
([already hosted?](docs/connect.md#get-your-keys)). Then follow the
[Cloudflare guide](docs/cloud.md) and choose [who can sign in](docs/auth.md).
You pay Cloudflare for hosting (Workers Paid, from US$5 a month).
[Connect a copy](docs/connect.md) covers keys, local runs and deploying by hand.

## Keep building

The repo uses Next.js, React, TypeScript, shadcn/ui, Tailwind, and Recharts.
It includes [agent instructions](AGENTS.md), skills for adding pages, querying
data and deploying, and checks for auth, store scope, data contracts, and browser
accessibility (WCAG 2.2 AA with axe, keyboard, and 320px reflow coverage).
Warehouse queries run on the server.

```sh
pnpm check      # Format, lint, types, guardrails, and unit tests
pnpm test:e2e   # Production build and browser tests
```

| Guide                                    | Read it when you need to…                                    |
| ---------------------------------------- | ------------------------------------------------------------ |
| [Hosted app](docs/managed.md)            | Change the hosted app, sign in locally, update from template |
| [Reports](docs/reports.md)               | Know what a report counts and what data it needs             |
| [Queries and metrics](docs/data.md)      | Work with schemas, SQL, money, dates, and freshness          |
| [Check a number](docs/reconciliation.md) | Compare a changed dashboard with a reviewed reference        |
| [Agent prompts](docs/prompts.md)         | Add a report, change a component, or check a number          |
| [Cloudflare setup](docs/cloud.md)        | Host your own copy and deploy it                             |
| [Operations](docs/operations.md)         | Diagnose errors, rotate secrets, or roll back a release      |

This is a 0.1.0 preview with no stable release yet; see
[release readiness](docs/maintainers/release-readiness.md).

[MIT license](LICENSE) · [Security](SECURITY.md) · [Support](SUPPORT.md) · [Contributing](CONTRIBUTING.md)
