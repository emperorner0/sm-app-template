# SourceMedium App Starter: agent instructions

This customer-owned Next.js app reads a SourceMedium BigQuery warehouse on the server for trusted viewers.
SourceMedium hosts it by default (docs/managed.md). You can also host a copy on your own Cloudflare with your own app
keys (docs/connect.md, docs/cloud.md). Without configuration it runs on clearly labeled sample data.

Publishing live data, production deploys, and destructive actions need the person's explicit go-ahead. Never ask for a SourceMedium admin credential.

Make the first useful SourceMedium data app easy. Prefer the existing defaults
and copy the closest view before introducing a new pattern. Add configuration
only for real customer differences; share code when multiple views need it.
Keep feature code explicit and examples independently removable.
UI primitives own styling and interaction; shared patterns own report behavior;
features own their queries and presentation. Shared code never imports a feature.
Keep only UI components the app uses; add more when a view needs them.

## Quick start

- Setup: Node.js and pnpm as in [README.md](README.md#run-it-locally), then `pnpm install --frozen-lockfile`.
- `pnpm dev`: checks configuration, then serves on http://127.0.0.1:3000.
- Check a change: see Checks below.
- Publish: on a hosted copy, push a task branch for a preview; a workspace admin or editor publishes it
  (docs/managed.md#change-a-hosted-app). On a self-hosted copy, follow the `sm-cloud` skill and docs/cloud.md; deploy by
  hand only with `pnpm run deploy:preview` or `pnpm run deploy` (never `pnpm deploy`, a pnpm built-in). Both run
  `pnpm check:deploy` first; do not bypass that gate or run it again before them.

## Commands

- `pnpm signin`: read a hosted app's data locally as yourself (docs/managed.md#local-development).
- `pnpm app:setup plan|status|credentials`: self-hosted setup intent, readiness and private-entry destination (docs/setup.md).
- `pnpm reconcile <reference.json> <export.csv>`: compare a reviewed reference with a scoped live CSV (docs/reconciliation.md).
- `pnpm schema <relation>`: a relation's columns and types (never rows).
- `pnpm skills:sync`: run after editing anything in `.agents/skills`.
- `pnpm template:update`: bring in the template's newer changes as one commit, keeping yours; on conflicts it commits nothing and prints how to finish (docs/managed.md#update-from-the-template).

Also: `pnpm diagnose`, `pnpm build`, `pnpm build:cloudflare`.

## Checks

While you work, run only what covers your change:

- Touched tests: `pnpm test <path>` (for example `pnpm test src/features/products`).
- Types and lint: `pnpm typecheck`, `pnpm exec eslint <files>`; `pnpm format` fixes formatting.
- One view's browser test after a UI change: `pnpm test:browser src/features/<view>/<view>.e2e.ts --project sample` (it builds first).
  Browser and unit tests run with `src/lib/test-settings.ts` in place of those `app.config.ts` values.
- Commerce and attribution SQL: `uv run --script tests/test_commerce_sql.py` and `tests/test_mta_sql.py`. After editing `.agents/skills`: `pnpm skills:sync`.

Before the change is merged or published, run `pnpm check` once: format, lint, types, auth and store-scope coverage, skill copies,
all tests, and, where `uv` is installed, the commerce and attribution SQL on DuckDB fixtures (CI always runs it). Under a minute.
Run all browser tests (`pnpm test:e2e`) only after shell, navigation or shared-pattern changes.

## Repo map

```text
app.config.ts                 Name, logo, navigation (with each view's canonical metrics), store labels, currency, date defaults
src/app/(app)/<route>/page.tsx  One line re-exporting a feature's page
src/features/<view>/          One view: queries.ts (contract), rows.ts (row schema),
                              bigquery.ts (live SQL), sample.ts (fixtures), page.tsx
src/components/shell/         Sidebar, top bar, mode chip, agent prompt composer, filter bar, report page frame
src/components/patterns/      KPI card, data table, card grid, data states, DataRegion
src/components/charts/        Recharts chart card with a table view
src/components/ui/            shadcn/ui primitives, copied and editable
src/styles/tokens.css         Colors, fonts, radius, chart palette (the rebrand file; the icon is src/app/icon.svg)
src/lib/auth/                 requireViewer(), Basic and Cloudflare Access guards
src/lib/config/env.server.ts  The only configuration parser
src/lib/data/                 BigQuery client, decoders, errors, catalog, store roster
src/lib/filters.ts, format.ts URL filters; server-side number and date formatting
worker.ts                     Worker entry: vinext's handler plus byte ranges for files
contracts/                    SourceMedium's contracts, copied byte for byte (never edit; see below)
docs/                         Guides (index below)
```

Never edit SourceMedium's copied files: `contracts/*` (except `contracts/demo-media-v1/`, see CONTRIBUTING.md),
`scripts/agent_env.py` and `.agent-tools.json`. SourceMedium replaces them whole.

## The five rules

1. **Call `requireViewer()` in every data function.** Every exported async
   function in `bigquery.ts` and `queries.ts`, every route handler, and every
   server action starts with `await requireViewer()`. Store loaders pass
   `{ storeId: filters.storeId }`; live loaders also pass `live: true`. Never import
   `lib/data/warehouse.server.ts`. `pnpm check` enforces guard calls and warehouse imports.
2. **Format dates and numbers on the server** with `src/lib/format.ts`, and pass
   strings to client components. Locale formatting anywhere else in `src`, or
   importing `format.ts` into a `"use client"` file, fails lint, because server
   and browser can disagree.
3. **Keep filters in the URL** (`?store=&from=&to=`, or a rolling `range=` preset,
   plus the view's own). Read them in the page's `searchParams`; there is no client data store.
   Pass parsed, shareable view filters as `ReportPage agentFilters` (docs/prompts.md).
4. **Inspect the schema before writing SQL**: the SourceMedium MCP
   (`search_data_catalog` with `tables`) or `pnpm schema <relation>`. Never guess a column.
5. **Never paste a secret** into chat, code, a commit, or a log. Do not inspect
   `.env*` (except `.env.example`), `.dev.vars*`, or dump environment values.
   Run `pnpm diagnose` yourself; it consumes configuration without printing it.
   For authorized debugging on a self-hosted copy, reuse the previews' Development app
   credential entered privately by the person (docs/cloud.md#debug-with-live-data).

## Add a page

1. Create `src/features/<name>/` with `queries.ts` (types plus a `get<Name>`
   dispatcher that calls `requireViewer()` and picks live or sample), `rows.ts`
   (a Zod row schema built from `bq.*` decoders), `bigquery.ts` (parameterized
   SQL through `warehouse.query`), `sample.ts` (deterministic fixtures in
   BigQuery's wire format), and `page.tsx` using `ReportPage`.
2. Add `src/app/(app)/<route>/page.tsx`: `export { default, metadata } from "@/features/<name>/page";`
3. Add one entry to `nav` in `app.config.ts`; list the canonical metric names the view
   presents in its `metrics` so Explore your data can link to it. Name what it reads in
   `requirement: { relation, fields }` and `dataNeeded`, so a store without that data sees
   what is missing instead of an empty report, and the sidebar lists it under Needs data.
   A report of independent sections declares `sections` keyed by section id instead, and
   passes `missing={missingSection?.(key, heading)}` to each section's `DataRegion`.
4. Wrap each data region in `<Suspense key={…the filters it reads…} fallback={<LoadingState …/>}>`
   and `<DataRegion timestamp={timeZone}>` (from the `ReportPage` context), so it
   has loading, empty, error, and incompatible-schema states. In a report of
   several sections, wrap each in `<SectionBoundary key={…the filters it reads…} heading>` so one failure stays in its section; the key lets new filters retry it (Next resets a caught error only on a new pathname) and remounts the Suspense inside, which then needs no key of its own. A bounded aggregate view may opt into `maxDays={appConfig.summaryMaxDays}`; pass the same maximum to its `csvExport`. Keep detail views at the shorter default. A view with no date
   range (current state, such as inventory) passes `dates={false}` to `ReportPage`.
   **About this data** lists each `KpiCard description`; mark any other metric
   explanation `data-metric-definition="Metric label"` so it is listed too.
5. Add tests beside the view: `fixture-contract.test.ts` (sample shape and
   totals), `live-contract.test.ts` (the SQL, the `store_id` and other parameters,
   and truncation against the fake BigQuery; copy an example view's), and
   `<view>.e2e.ts` for interactions. Run them as Checks describes.

Copy `products` for a simple page (KPIs, one chart, one table; the simplest view),
`overview` (multi-measure daily summaries, grains, comparisons, CSV),
`performance` (business metric groups and platform comparison/detail period tables),
`paid-marketing` (filters), `creatives` (cards), `orders` (search/detail),
`retention` (cohorts), or `commerce` (independently gated sections), all in `src/features`. See `docs/removing-the-example.md`
to delete any of them.

## Keep reports simple

A viewer should see the numbers before anything else. When you add or change a report, follow
[DESIGN.md, Report Rules](DESIGN.md#report-rules): KPIs first, each control beside what it changes,
each thing said once, and a store owner's words.

## SQL and data

- SQL is written by developers, never built from browser input. Browser input
  becomes typed named parameters (`@store_id`), or picks from a fixed map in code.
- Store names and brands come from `dim_stores` via `loadStores()`; keep IDs in URLs.
- Keep `sm_store_id = @store_id` on every single-store data source read (`pnpm check` enforces it). The reviewed exceptions are All stores and Today (Live), which filter a bounded canonical roster through `@store_ids`; see `docs/data.md#store-scope`.
- Fully qualified names come from `warehouse.table("<relation>")`; your own
  datasets in the warehouse project: `warehouse.table("customized_views.my_table")`.
- Aggregate in SQL. Every query has `maxRows`; more rows fail with
  `result_too_large` unless a list that says it is partial sets `partial: true`
  and shows `result.truncated`. Totals are never computed from a truncated list.
- INT64 decodes to `bigint`, FLOAT64 to a finite number, DATE stays a string.
- Label money with the report's reporting currency. Each store's
  `dim_stores.store_currency_code` is the source of truth; `app.config.ts`
  `currency` (deployment) and `reportingCurrencies` (per store) are explicit
  overrides. A missing or unrecognized code leaves live money unlabeled.
  A label formats amounts; it does not convert them. Keep NUMERIC exact,
  add with `sumDecimals`, format with `formatMoney`, and pass the report's
  reporting currency. Read each field's type: platform-reported revenue is
  FLOAT64. Never add across stores. Do not label from `order_currency_code`.
- Dates are each store's calendar dates in its SourceMedium time zone. Take
  today and times from `ReportContext.today` and `timeZone` (or `resolveReportStore()`), never
  the server clock's date or UTC.
- Show "Loaded at" (with the origin time of any cached data result) and "Data freshness unknown"; never claim freshness from `MAX(date)`.

## UI

Follow [DESIGN.md](DESIGN.md) for look and layout: theme classes from `src/styles/tokens.css`, never raw colors;
the primitives in `components/ui` and the patterns in `components/patterns`. Charts use `--chart-1`…`--chart-8`
in order, one y-axis, and keep the table view; two measures on different scales get two charts.
A chart that can show several measures its loaded rows already carry uses
`charts/metric-chart` `MetricChart`: a short list of server-formatted measures, one at a time
on one y-axis, switched from the title without a request, named in the URL and remembered
per browser (list its `param` in `ReportPage chartParams`; `pnpm check` names a missing one). A measure that changes which
rows load, such as a top-10 ranking, stays a report filter.
Comparisons: opt into `ReportPage comparisons` only when querying every period the
context's `plan` names, and build them with `lib/comparison.ts`, `lib/time-grain.ts`,
`lib/data/period-sql.ts` and `patterns/kpi-delta.ts` as [docs/data.md](docs/data.md#period-comparisons)
describes. Every compared measure declares `better` (`higher`,
`lower` or `neutral`) beside its definition, as `PRODUCT_METRICS` does; never infer it from
a name. Pass it to `kpiDelta`, and use `changeCell` for a table's change column.
Section titles use `patterns/section-header`; an empty region offers its way
out through `DataRegion emptyAction`. Collapsible explanations use `components/ui/disclosure`.
A notice the viewer can fix in the controls (a bad link) is `ErrorState tone="warning"`;
a failed load keeps the default tone.

## Route handlers and downloads

A `route.ts` handler (a CSV download, an API) calls `await requireViewer()`
first, like any data function. On a `WarehouseError`, return its `title` and
`remedy` with a 5xx status. A CSV download wraps its query in `csvExport()`
(`src/lib/csv.server.ts`), which applies the page's store, dates and errors. Exports carry raw values (exact decimals, ISO
dates), not display formatting. React's `cache` does not span a route handler;
`requireViewer()` shares its result per request with `requestScoped`
(`src/lib/request-scope.ts`), which also shares your own per-request work there.
This app is read-only: anything that writes or
acts for a person needs a real per-person authorization design first.

## Runtime constraints (Cloudflare Workers, tested)

- Runs on workerd via vinext with `nodejs_compat` (Workers Paid plan: a page
  needs more than the Free plan's 10 ms of CPU). WebCrypto, `fetch`, and `jose`
  work; there is no file system at runtime.
- Files in `public/` pass the viewer guard like pages. Keep `public/` media small and put larger
  video in R2, outside the viewer guard ([docs/cloud.md](docs/cloud.md#files-in-public)).
- `src/middleware.ts` runs in the edge runtime: no Node-only APIs there.
- Configuration comes only from runtime variables, read per request through
  `readConfig()`. Never read configuration at module scope or build time.
- Use plain `<img>` for remote images (no `next/image` optimization on Workers);
  any https image host is allowed (`src/lib/security-headers.ts`).
- Pages are dynamic and private (`Cache-Control: private, no-store`); never cache
  HTML or RSC. Query results are cached only through the Warehouse's query cache
  (`src/lib/data/query-cache.server.ts`): a query opts in with
  `cache: CACHE_POLICY.<kind>`, and Orders, detail rows, evidence and
  authorization are never cached ([docs/data.md](docs/data.md#the-query-cache)).

## Guides

- `docs/managed.md`: apps SourceMedium hosts, local development with `pnpm signin`, cloud agents, template updates.
- `docs/local-preview.md`: run `pnpm dev` against a real warehouse as your own gcloud login (`SM_HOSTING=local-gcloud`), this computer only.
- `docs/data.md`: relations, SQL, money, dates, comparisons, cache; `docs/reports.md`: what each report counts.
- `docs/reconciliation.md`: checking a number; `docs/removing-the-example.md`: deleting views; `docs/prompts.md`: composer context and starter prompts.
- Self-hosted copies only: `docs/cloud.md`, `docs/connect.md`, `docs/auth.md`, `docs/setup.md`; `docs/operations.md`: errors and secrets.
- `CONTRIBUTING.md`, `docs/maintainers/`: SourceMedium maintainer work (cloud agents, release checklist, demo media); not customer setup.
- `PRODUCT.md`, `DESIGN.md`: who the app serves and how it looks; follow them when you add or restyle a view. `pnpm ui-capture --out <dir>` screenshots the views on sample data for a design review.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
