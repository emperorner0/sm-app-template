---
name: sm-data
description: Use when reading SourceMedium warehouse data in this app - finding a table or column, writing or changing SQL in a src/features/*/bigquery.ts file, decoding rows, or checking that a number is right.
---

Follow `docs/data.md` in this repository. In order:

1. Discover the relation and its columns with the SourceMedium MCP
   (`get_data_context`, then `search_data_catalog`, whose `tables` argument
   describes columns) or `pnpm schema <relation>`. Never guess a name. Without
   local live configuration, this command uses the bundled snapshot, not the
   customer warehouse. In a cloud agent, follow `docs/managed.md#cloud-agents`
   for a hosted app, or `docs/cloud.md#debug-with-live-data` for an optional
   Development credential on a copy you deploy yourself. Run schema checks
   yourself without inspecting the key or token; never request the production
   credential.
2. Write parameterized SQL in the feature's `bigquery.ts`, starting with
   `await requireViewer({ live: true, storeId: filters.storeId })` (AGENTS.md, rule 1).
   Keep `sm_store_id = @store_id` on every data source read; see `docs/data.md#store-scope`.
3. Decode with a Zod row schema in `rows.ts` built from `bq.*` decoders.
4. Check the result as `docs/reconciliation.md` describes before building charts
   on it. If you cannot compare with an independent source, say the numbers are
   unverified in your report and name the comparison that remains.
5. When adapting a reference dashboard, follow "Reconcile a reference period" in
   `docs/reconciliation.md`.

Before the change is merged or published, run `pnpm check` once.
