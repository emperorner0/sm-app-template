# Check numbers and reconcile a reference

Passing tests, `pnpm check` and a successful connection check do not verify
warehouse numbers. They do not establish definitions or freshness either. When
you cannot compare with an independent source, report the number as unverified
and name the comparison that remains.

## Check one number

1. Fix the scope: metric, store, dates in the store's time zone, sales channel or
   ad platform, and reporting currency (with the conversion rules and
   source-account exceptions in [money and
   currency](data.md#money-and-currency)).
2. Compare with the SourceMedium MCP's `query_metrics` for the same scope, or
   with a number someone has reviewed.
3. If they differ, explain why from the SQL and the catalog definition before
   changing any code. A catalog formula is not an independently verified total.
4. Without `query_metrics`, use an existing read-only BigQuery login only with
   the person's authorization: inspect the schema, constrain the query to the
   agreed project, store and dates, use typed parameters and a maximum bytes
   billed. Never read or copy the app key. SourceMedium publishes the [SM
   BigQuery Analyst skill
   (v1.1.0)](https://github.com/source-medium/skills/tree/v1.1.0/skills/sm-bigquery-analyst)
   for this; it uses your own `gcloud` login.

## Reconcile a reference period

Before replacing an existing dashboard, choose a completed reference period and
freeze its store, calendar dates and time zone, reporting currency, selected
sales channels, advertising platform and attribution window. Copy the app's
scoped CSV after querying live data, and keep both references privately under
`.sm/`.

Start with one business period and one platform period. Record each expected total
and its source field definition in a JSON reference like this:

```json
{
  "report": "business",
  "source": "Reviewed reference dashboard, exact page and filter state",
  "store": "your-store-id",
  "from": "2026-09-01",
  "to": "2026-09-30",
  "currency": "USD",
  "channels": ["your-reviewed-channel"],
  "grain": "month",
  "platform": "",
  "metrics": [
    {
      "field": "revenue",
      "expected": "100.00",
      "tolerance": "0.01",
      "definition": "SUM(order_net_revenue), after discounts and refunds"
    },
    {
      "field": "orders",
      "expected": "10",
      "definition": "SUM(order_count) from Executive Summary, not valid-order detail"
    }
  ]
}
```

These values are illustrative, not verified business data. Replace every scope
value, expected total and definition with reviewed reference evidence. `report` is
`overview`, `business`, `platforms` or `geography`; use the exact exported column
names. For one advertising platform, use its `source_system` value in `platform`;
empty means combined platforms. An empty channel array means all channels, not an
inferred brand-specific subset.

```sh
pnpm reconcile .sm/reference.json .sm/live-export.csv
```

The command requires live data, matching scope and exactly one full-selection
total. It compares decimal text exactly at up to nine fractional places, with only
the tolerance you provide. Platform FLOAT64 values with greater precision or
exponent notation stay unresolved; review their precision rather than rounding
them silently. It writes a private `.sm/reconciliation-report.json`, prints MATCH
or UNRESOLVED per measure and exits with an error while any measure is
unresolved. A match covers only the recorded definition, scope and tolerance.

A geography reference uses `"report": "geography"`, `"grain": "day"` and an
explicit `date_basis` of `created` or `processed`, plus `country` and `region`
when filtered. Its CSV always names `population: valid` and must match every
destination and date-basis field. Compare with `/geography/export` and its
independent total, not a sum of visible map groups. Explicit processed uses the
created date as a fallback, so a processed-only external reference is not
equivalent.

## Explain differences

Check scope first, then field definitions, null handling, row grain, attribution
windows and click measures. Do not add deduplication to platform data whose hidden
breakdowns are additive. Do not change SQL to force a reference value. Keep
unresolved differences visible with the likely cause and the evidence needed to
close them.

- Summary order counts are published FLOAT64 measures and can differ from
  valid-order detail. New and repeat purchase counts are order measures, not
  unique customers.
- Summary order measures count valid [sales
  channels](data.md#sales-channels-and-ad-platforms) only and spend counts every
  row; record the same definition in the reference.
- Unique customer totals are not additive across periods or channel groups; CAC
  needs a separately reviewed customer denominator.
- Demand before returns is published gross revenue after discounts. MER uses
  store net revenue. Platform revenue and conversions add platform claims, which
  can overlap and are not deduplicated store sales.

## Demo warehouse

SourceMedium's demo warehouse masks numeric metric columns, including summary
order counts, without multiplying order rows. Demo summary orders therefore need
not match a count of valid order rows. Compare Overview with the catalog's summary
metrics for the same store, dates and every channel, and never divide by a fixed
factor or apply a demo adjustment to customer queries.
