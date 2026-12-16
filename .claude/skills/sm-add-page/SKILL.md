---
name: sm-add-page
description: Use when adding, replacing, or removing a page or view in this app - a new route, a navigation entry, a chart, table, KPI, or card grid backed by warehouse data.
---

Follow "Add a page" in `AGENTS.md`, and `docs/removing-the-example.md` when deleting a view:

1. A route file in `src/app/(app)/<route>/page.tsx` and one `nav` entry in `app.config.ts`.
2. A feature folder copied from the closest example view; `AGENTS.md`, "Add a
   page", says which. `products` is the simplest.
3. The patterns in `src/components/patterns` (KPI card, data table, card grid,
   ranked breakdown, cohort matrix) and the chart card in `src/components/charts`,
   each region inside `<Suspense>` and `<DataRegion timestamp={timeZone}>` for its
   four states. When the loaded rows carry several measures on one scale, offer them
   with `MetricChart` and list its `param` in `ReportPage chartParams`;
   pick one in browser checks with `chooseMeasure` from e2e/helpers.ts.
4. Data work per the `sm-data` skill. Every SQL string that reads
   `warehouse.table(...)` keeps `sm_store_id = @store_id`; `pnpm check` fails without it.
5. Reuse `SelectFilter` for choices; it applies on change. Typed inputs use
   `form={REPORT_FILTER_FORM_ID}` from `lib/filters` inside `TypedFilters` with their
   own submit button, which applies only them. See `docs/reports.md#filter-controls`.
   For several sales channels, wrap `MultiChannelFilter` in `SalesChannelFilter`
   outside the roster's Suspense boundary, filter with `SALES_CHANNEL_PREDICATE`,
   and keep an explicit All as `sales_channel=` in links and exports.
6. Pass the feature's parsed, shareable filters as `ReportPage agentFilters`; never raw
   `searchParams`, searches, or row IDs. Shared patterns expose prompt targets automatically.
   See `docs/prompts.md` for custom targets and named omissions.
7. Tests beside the view, as in `AGENTS.md` step 5: `fixture-contract.test.ts` (sample
   shape and totals), `live-contract.test.ts` (SQL, the `store_id` parameter and the
   other parameters, and truncation against the fake BigQuery), and `<view>.e2e.ts`
   for interactions.

Run checks as `AGENTS.md`, Checks, describes: the view's own tests and browser spec while you work, then `pnpm check` once before the page is merged or published.

A summary view with a range longer than the default passes the same maximum to
`ReportPage` and `csvExport`, bounds its aggregate rows, and keeps partial-period
labels and full-selection totals.

For browser checks of native selects, use `choose` from e2e/helpers.ts; it waits until the control is hydrated and interactive. Controls whose choices are fixed should render outside query Suspense boundaries. Keep applied values available while loading any data-dependent roster.
