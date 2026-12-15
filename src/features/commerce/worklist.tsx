import { PlatformMark } from "@/components/patterns/platform-mark";
import { decimalToNumber } from "@/lib/data/decimal";
import { adPlatformLabel } from "@/lib/ad-platforms";
import { Disclosure } from "@/components/ui/disclosure";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/patterns/data-table";
import {
  EMPTY_VALUE,
  formatAttributedConversions,
  formatCount,
  formatDate,
  formatLabel,
  formatMeasure,
  formatMoney,
  formatMonth,
  formatPercent,
  formatUtcObservation,
} from "@/lib/format";
import {
  LIST_ROWS,
  modules,
  REPLIED_WITHIN,
  SHIPPED_WITHIN,
  TARGET_HOURS,
  waitingTime,
  type CommerceModule,
} from "./modules";

const descriptions: Partial<Record<CommerceModule, string>> = {
  subscriptions:
    "Opening active subscriptions come from the previous day’s closing balance. A blank means that balance is unavailable. Skio pauses, failed payments and recoveries can change active counts without a start or cancellation.",
  "subscriber-movement": "Unique subscriber activity by day. One subscriber can hold several subscriptions.",
  "subscriber-cohorts":
    "Compare equally mature months. Each cell is the percentage of the original signup cohort retained. A blank is a month the cohort has not reached.",
  "cancel-reasons":
    "Includes subscriptions started and cancelled on the same day. Only Skio includes these same-day cancellations in movement totals. Reasons are grouped by product variant and billing cadence. Unrecorded reasons stay visible. Save rates require cancellation-flow entries and outcomes.",
  "mrr-exposure":
    "Known monthly revenue by provider and currency, excluding bundle components. Recovery inside active MRR already counts toward the total (including Recharge retries). Other recovery can include failed Skio payments. Blank recovery means unsupported. Check unknown amounts before forecasting.",
  collections:
    "Settled Recharge charges net of refunds, by processing date and currency. Paid charges count settled charges with a positive amount after refunds; the collected total includes every settled charge. Checkout and recurring charges are listed separately.",
  "billing-queue":
    "Failed Recharge charges from the last 30 days or with a retry still ahead, newest first, and charges scheduled in the next 30 days, soonest first. Each status lists up to 50 charges, and its totals count every charge in that status. Examine the error and next retry. Scheduled amounts may change before collection.",
  "first-renewal":
    "A paid charge is a settled Recharge charge with a positive amount after refunds. A paid recurring charge on a later day than the first paid charge, within 90 days, counts once. Only completed observation windows are shown. Subscribers without a stable ID are excluded.",
  "cohort-value":
    "Settled Recharge revenue per original Recharge subscriber over their first 90 calendar days, by charge currency. Includes subscribers with no collected revenue in that currency. Only mature signup cohorts with linked charge coverage appear.",
  "stock-cover":
    "Eligible stock across the store divided by average daily gross units ordered through the sources that hold that stock over the last 28 completed days. Units sold through other sources, such as a marketplace that ships its own stock, show separately and do not shorten cover. Oversold variants have zero days of cover. Unmatched positions are excluded.",
  "renewal-stock":
    "Next scheduled renewal per active subscription over the next 30 days. Compares matched variants across the store. Unmatched or unavailable stock is unknown. Orders, skips and replenishments can change this estimate.",
  "service-quality":
    "Closed by close date, excluding spam. Estimated median resolution counts tickets with a public agent reply between creation and close. Richpanel treats all messages as public and Gorgias can default missing visibility to public. Single-message closures count one message total, even without an agent response. CSAT uses scored tickets.",
  "closed-tickets":
    "Most recent closure of each closed ticket, grouped by its local close date, excluding spam. Compare with tickets opened during the same period.",
  "first-reply": `Customer tickets by creation date, excluding spam. Estimated median time to the first agent message marked public at or after creation. Tickets still waiting count at their wait so far, so while any wait the median is a lower bound that can still rise. Tickets closed without a reply are left out. Richpanel treats all messages as public and Gorgias can default missing visibility to public. Counts show response coverage by desk. First replies within ${TARGET_HOURS.reply} hours counts only tickets created at least ${TARGET_HOURS.reply} hours before the latest update, so each outcome is final; a ticket still waiting counts as late.`,
  "paid-attribution":
    "Top 100 paid placements by spend on touch dates. Matching names show campaign / ad group / ad IDs. Platform conversions can overlap. Brand, channel-only and non-DTC rows retain spend but receive no modeled credit. Recent days can gain credit as customers purchase. Compare placements within the same reporting basis.",
  "model-comparison":
    "All published journeys, including purchases outside the valid online cohort. Warehouse purchase-journey credit by marketing channel within the configured lookback (default 120 days). Date selection uses purchase date. Each model assigns its own eligible credit.",
  "fulfillment-history": "Open orders as of the latest Shopify update in each day's snapshot.",
  "support-history": "Open tickets as of each help desk's latest update in each day's snapshot.",
  "shipping-speed": `Estimated medians for orders created in the selected period. First shipment measures order creation to the first observed successful fulfillment. Transit measures that shipment’s observed dispatch to delivery. Orders still waiting count at their wait so far, so a week with any still waiting shows a lower bound that can still rise. Fulfilled orders without a fulfillment time, and orders with nothing left to ship, are left out. Counts show timing coverage. Shipped within ${TARGET_HOURS.ship} hours counts only orders created at least ${TARGET_HOURS.ship} hours before the latest update, so each outcome is final; an order still waiting counts as late.`,
  "fulfillment-age": "Every open record is included in the counts. Filter the worklist below to find any of them.",
  "service-age":
    "Every open ticket except spam is included in the counts. Filter the worklist below to find any of them.",
  fulfillment: `Outstanding Shopify orders, oldest first. Age runs from order creation. Filters and search apply to every open order, including those beyond the first ${LIST_ROWS} results.`,
  "customer-service": `Open tickets except spam, oldest first. Age runs from ticket creation. Filters and search apply to every open ticket, including those beyond the first ${LIST_ROWS} results.`,
  inventory: `Eligible stock positions by source and location, lowest available quantity first. Shows up to ${LIST_ROWS} results. Select a SKU to see its stock at every location. On hand, committed and incoming are blank where the source does not report them.`,
  "subscription-list": `Up to ${LIST_ROWS} subscriptions by published signup date, newest first. Timestamps are shown in UTC.`,
  attribution: "Every valid order counts once, including orders with missing or conflicting evidence.",
};

const moneyColumns = new Set([
  "Spend",
  "Recovery inside active MRR",
  "Known monthly run rate",
  "Recovery outside active MRR",
  "Collected net of refunds",
  "Charge amount",
  "90-day net revenue per subscriber",
]);
const quantityColumns = new Set([
  "Waiting time",
  "Units fulfillable",
  "Available units",
  "Eligible orders",
  "Units sold in 28 days",
  "Units sold through other sources",
  "Days of cover",
  "Potential shortfall",
  "Units due",
  "On hand",
  "Committed",
  "Incoming",
  "Cohort size",
  "Subscriptions ended",
  "Excluded bundle components",
  "Subscriptions with unknown run rate",
  "Paid charges",
  "Paid renewal within 90 days",
  "Eligible subscribers",
  "Renewal (%)",
  "Closed tickets",
  "Agent-handled tickets",
  "Median resolution, agent-handled tickets (hours)",
  "Single-message closures (%)",
  "Average CSAT",
  "CSAT responses",
  "CSAT response rate (%)",
  "Tickets opened",
  "Recorded responses",
  "Median first reply (hours)",
  REPLIED_WITHIN,
  "Open records",
  "Observed help desks",
  "Help desks in period",
  "Platform conversions",
  "First",
  "Linear",
  "Last",
  "First-touch orders",
  "Last-touch orders",
  "Observed first shipments",
  "Median hours to first shipment",
  "Observed first-shipment deliveries",
  "Median transit hours, first shipment",
  SHIPPED_WITHIN,
]);
// Rounded to one decimal in SQL, so they print one.
const oneDecimalColumns = new Set([
  "Days of cover",
  "Renewal (%)",
  "Single-message closures (%)",
  "CSAT response rate (%)",
  REPLIED_WITHIN,
  SHIPPED_WITHIN,
]);
const categoryColumns = new Set(["Billing type", "Billing status", "Channel", "Status", "Priority"]);
// Quantities a source may not report: blank rather than unknown.
const reportedColumns = new Set(["On hand", "Committed", "Incoming"]);
// One value for the whole section, shown once above the table rather than in every row.
const summaryColumns = new Set([
  "Charges in status",
  "Amount due in status",
  "Closed without close time",
  "Shopify updates through (UTC)",
  "Matching records",
  "Total placements",
  "Listed spend share",
  "Listed last-touch share",
]);
type HeaderOf<K extends CommerceModule> = (typeof modules)[K]["headers"][number];
/**
 * A record's page in its source system, linked from the column that names the record. A header
 * renamed in modules.ts stops compiling here rather than silently dropping the links.
 */
const recordLinks = {
  fulfillment: { column: "Shopify admin link", opens: "Order" },
  "customer-service": { column: "Help desk link", opens: "Ticket" },
} as const satisfies { [K in "fulfillment" | "customer-service"]: { column: HeaderOf<K>; opens: HeaderOf<K> } };
const matchingNouns: Partial<Record<CommerceModule, [one: string, many: string, first: string]>> = {
  fulfillment: ["open order", "open orders", "oldest"],
  "customer-service": ["open ticket", "open tickets", "oldest"],
  inventory: ["stock position", "stock positions", "lowest"],
};
/** Only a web page opens from a link; any other value stays text. */
const webPage = (raw: string | undefined) => (raw && /^https:\/\/\S+$/.test(raw) ? raw : undefined);

/** How many records match the worklist's filters, and how many of them the page lists. */
export function matchingRecords(section: CommerceModule, rows: string[][], filtered: boolean) {
  const nouns = matchingNouns[section];
  const index = (modules[section].headers as readonly string[]).indexOf("Matching records");
  const raw = rows[0]?.[index];
  if (!nouns || !raw || !/^\d+$/.test(raw)) return undefined;
  const [one, many, first] = nouns;
  const total = BigInt(raw);
  const noun = total === 1n ? one : many;
  if (BigInt(rows.length) < total)
    return `Showing the ${first} ${formatCount(rows.length)} of ${formatCount(total)} ${filtered ? "matching " : ""}${noun}.`;
  return filtered ? `${formatCount(total)} matching ${noun}.` : undefined;
}

/** "Includes Shopify updates through …" for a current-state count, from the store's latest synced order. */
export function shopifyUpdatesThrough(raw: string | undefined) {
  return raw && raw !== "Unknown" ? "Includes Shopify updates through " + formatUtcObservation(raw) + "." : undefined;
}

/** Closed tickets that cannot be dated by their close time, so no closed-ticket count includes them. */
export function closedWithoutCloseTime(raw: string | undefined) {
  const count = raw && /^\d+$/.test(raw) ? BigInt(raw) : 0n;
  if (count === 0n) return undefined;
  return count === 1n
    ? "1 closed ticket created in this period has no close time and is not counted."
    : formatCount(count) + " closed tickets created in this period have no close time and are not counted.";
}

function placementCoverage(row: string[] | undefined, listed: number) {
  const labels: readonly string[] = modules["paid-attribution"].headers;
  const read = (name: HeaderOf<"paid-attribution">) => row?.[labels.indexOf(name)];
  const total = read("Total placements");
  if (!total || !/^\d+$/.test(total)) return;
  if (BigInt(total) === BigInt(listed)) return `Showing all ${formatCount(listed)} matching placements.`;
  const spend = decimalToNumber(read("Listed spend share") ?? null);
  const last = decimalToNumber(read("Listed last-touch share") ?? null);
  const shares = [
    spend === null ? null : `${formatPercent(spend)} of spend`,
    last === null ? null : `${formatPercent(last)} of last-touch credit`,
  ].filter(Boolean);
  return `Showing ${formatCount(listed)} of ${formatCount(BigInt(total))} placements${shares.length ? ", covering " + shares.join(" and ") : ""}.`;
}

// Per status: every charge counted before the 50-row limit, and its amount due per currency.
function billingTotals(rows: string[][]) {
  return ["Failed", "Scheduled"].flatMap((state) => {
    const listed = rows.filter((row) => row[0] === state);
    const [first] = listed;
    if (!first) return [];
    const charges = /^\d+$/.test(first[7] ?? "") ? BigInt(first[7] ?? 0) : null;
    const amounts = (first[8] ?? "Unknown") === "Unknown" ? [] : (first[8] ?? "").split(";");
    const parts = [
      state === "Failed"
        ? formatCount(charges) + (charges === 1n ? " failed charge" : " failed charges")
        : formatCount(charges) + (charges === 1n ? " charge" : " charges") + " scheduled in the next 30 days",
      ...amounts.map((part) => {
        const [code = "", amount = ""] = part.split(":");
        return formatMoney(amount, /^[A-Z]{3}$/.test(code) ? code : null);
      }),
    ];
    if (charges !== null && BigInt(listed.length) < charges)
      parts.push((state === "Failed" ? "showing newest " : "showing soonest ") + formatCount(listed.length));
    return [parts.join(" · ")];
  });
}
/** A section's description by sentence: what it shows first, then how it is measured. */
const sentences = (section: CommerceModule) => (descriptions[section] ?? "").split(/(?<=\.) /);
/** A section's one-sentence summary, the first sentence of its description. */
export function worklistSummary(section: CommerceModule) {
  return sentences(section)[0] ?? "";
}

export function CommerceWorklist({
  section,
  rows,
  truncated = false,
  filtered = false,
  skuHref,
  header = true,
  currency: reportingCurrency,
}: {
  currency?: string | null;
  section: CommerceModule;
  rows: string[][];
  /** The section had more rows than it lists (a `list` section, modules.ts). */
  truncated?: boolean;
  /** The worklist's own filters narrowed these rows. */
  filtered?: boolean;
  /** The inventory drilldown: the report showing one SKU's stock at every location. */
  skuHref?: (sku: string) => string;
  /** False when the page shows the heading and summary above the worklist's filters. */
  header?: boolean;
}) {
  const { heading, headers } = modules[section];
  const labels: readonly string[] = headers;
  const [summary, ...method] = sentences(section);
  const link = section === "fulfillment" || section === "customer-service" ? recordLinks[section] : undefined;
  const columns: DataTableColumn[] = headers.map((header) => ({
    key: header,
    header,
    sortable: true,
    align: quantityColumns.has(header) || moneyColumns.has(header) ? "right" : "left",
  }));
  const orders = section === "attribution" ? rows.reduce((sum, row) => sum + BigInt(row[1] ?? 0), 0n) : 0n;
  if (section === "attribution")
    columns.push({ key: "share", header: "Share of eligible orders", align: "right", sortable: true });
  const records: DataTableRow[] = rows.map((row, index) => {
    const cells: DataTableRow["cells"] = {};
    headers.forEach((header, i) => {
      let raw = row[i] ?? "Unknown";
      if (section === "stock-cover" && header === "Days of cover" && raw === "Unknown" && row[3] === "0")
        raw = row[4] && row[4] !== "0" ? "Sold only through other sources" : "No recent sales";
      // Before any record reaches its target, a share has nothing to count yet; it is not unknown.
      if ((header === SHIPPED_WITHIN || header === REPLIED_WITHIN) && raw === "Unknown") raw = "None due yet";
      // A scheduled charge has not failed, so it has no failure reason or retry.
      if (
        section === "billing-queue" &&
        row[0] === "Scheduled" &&
        raw === "Unknown" &&
        /^(Failure|Next retry)/.test(header)
      )
        raw = EMPTY_VALUE;
      if (section === "renewal-stock" && raw === "Unknown") {
        if (header === "Variant") raw = "Unmatched variant";
        if (header === "Available units" || header === "Potential shortfall")
          raw = row[1] === "Unknown" ? "Unknown · variant unmatched" : "Unknown · no eligible stock position";
      }
      const numeric = columns[i]?.align === "right";
      if (section === "paid-attribution" && numeric && header !== "Spend") {
        // FLOAT64 credit may arrive in scientific notation. Sort by the unrounded credit.
        const credit = decimalToNumber(raw);
        cells[header] = { display: formatAttributedConversions(credit), sort: credit };
        return;
      }
      const value = /^-?\d+$/.test(raw) ? BigInt(raw) : null;
      const decimal = /^-?\d+(?:\.\d+)?$/.test(raw);
      let display = raw;
      if (section === "paid-attribution" && header === "Platform") display = adPlatformLabel(raw);
      else if (header === "Waiting time") display = waitingTime(value);
      else if (moneyColumns.has(header) && decimal) {
        const currency = row[headers.findIndex((label) => label === "Currency")] ?? "";
        display = formatMoney(
          raw,
          section === "paid-attribution" ? (reportingCurrency ?? null) : /^[A-Z]{3}$/.test(currency) ? currency : null,
        );
      } else if (numeric && decimal) {
        display = value === null ? formatMeasure(raw) : formatCount(value);
        if (oneDecimalColumns.has(header)) display = Number(raw).toFixed(1);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        display = header.toLowerCase().includes("month") ? formatMonth(raw) : formatDate(raw);
      } else if (header.endsWith("(UTC)")) {
        display = formatUtcObservation(raw);
      } else if (categoryColumns.has(header) || (section === "attribution" && i === 0 && raw.includes("_")))
        display = formatLabel(raw);
      if (reportedColumns.has(header) && raw === "Unknown") display = EMPTY_VALUE;
      if ((header === "Team" || header === "Assignee") && section === "customer-service" && raw === "Unknown")
        display = "Unassigned";
      const href =
        link?.opens === header
          ? webPage(row[labels.indexOf(link.column)])
          : header === "SKU" && skuHref && raw !== "Unknown"
            ? skuHref(raw)
            : undefined;
      cells[header] = {
        display,
        leading: section === "paid-attribution" && header === "Platform" ? <PlatformMark platform={raw} /> : undefined,
        sort: numeric ? (value ?? (decimal ? Number(raw) : null)) : raw,
        tone: header === "Available units" && value !== null && value <= 0n ? "bad" : undefined,
        href,
        external: href !== undefined && link?.opens === header,
      };
    });
    if (section === "attribution") {
      const share = orders > 0n ? Number(row[1]) / Number(orders) : null;
      cells.share = { display: formatPercent(share), sort: share };
    }
    return { id: String(index), cells };
  });
  const defaultSortLabels: Partial<Record<CommerceModule, string>> = {
    fulfillment: "Oldest first",
    "customer-service": "Oldest first",
    "stock-cover": "Fewest days of cover",
    "renewal-stock": "Largest shortfall",
    inventory: "Lowest stock first",
    "first-renewal": "Newest cohort first",
    "cohort-value": "Newest cohort first",
    "cancel-reasons": "Most endings first",
    "subscriber-movement": "Newest day first",
    "shipping-speed": "Newest week first",
    "subscription-list": "Newest first",
  };
  const leadingColumns: Partial<Record<CommerceModule, string[]>> = {
    inventory: ["Product", "Location", "Available units", "SKU"],
    fulfillment: ["Order", "Waiting time"],
    "customer-service": ["Ticket", "Subject", "Waiting time"],
    "cohort-value": ["Signup month", "90-day net revenue per subscriber", "Currency"],
    "stock-cover": ["Product", "Variant", "Days of cover", "Stock observations", "Available units"],
    "renewal-stock": ["Product", "Potential shortfall", "Next due", "SKU", "Variant", "Units due", "Available units"],
    "first-renewal": ["First payment month", "Renewal (%)"],
    "service-quality": [
      "Team",
      "Median resolution, agent-handled tickets (hours)",
      "Agent-handled tickets",
      "Average CSAT",
      "CSAT responses",
    ],
    "shipping-speed": [
      "Order creation week",
      "Median hours to first shipment",
      SHIPPED_WITHIN,
      "Median transit hours, first shipment",
    ],
  };
  const priority = leadingColumns[section] ?? [];
  const ordered = [
    ...priority.flatMap((key) => columns.filter((column) => column.key === key)),
    ...columns.filter((column) => !priority.includes(column.key)),
  ];
  // Keep record-level times when positions were observed at different times.
  const snapshotIndex = headers.findIndex((header) => header === "Snapshot (UTC)");
  const sameSnapshot =
    section === "inventory" &&
    rows[0]?.[snapshotIndex] &&
    rows[0][snapshotIndex] !== "Unknown" &&
    rows.every((row) => row[snapshotIndex] === rows[0]?.[snapshotIndex])
      ? rows[0][snapshotIndex]
      : undefined;
  const notes =
    section === "billing-queue"
      ? billingTotals(rows)
      : [
          // A worklist that counts its matches says how many; any other list says only that it was cut short.
          matchingRecords(section, rows, filtered) ??
            (truncated ? `Showing the first ${formatCount(rows.length)}; the rest are not listed.` : undefined),
          section === "paid-attribution" ? placementCoverage(rows[0], rows.length) : undefined,
          shopifyUpdatesThrough(rows[0]?.[labels.indexOf("Shopify updates through (UTC)")]),
          closedWithoutCloseTime(rows[0]?.[labels.indexOf("Closed without close time")]),
        ].filter((note) => note !== undefined);
  const status = labels.indexOf("Status");
  const visibleColumns = ordered.filter(
    (column) =>
      !summaryColumns.has(column.key) &&
      column.key !== link?.column &&
      !(sameSnapshot && column.key === "Snapshot (UTC)") &&
      !(
        section === "customer-service" &&
        column.key === "Status" &&
        rows.every((row) => row[status]?.toLowerCase() === "open")
      ),
  );
  return (
    <div className="min-w-0 space-y-3">
      <div>
        {header && (
          <>
            <h2 className="text-lg font-semibold">{heading}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{summary}</p>
          </>
        )}
        {notes.map((note) => (
          <p key={note} className="mt-1 text-sm font-medium">
            {note}
          </p>
        ))}
      </div>
      <DataTable
        caption={heading}
        columns={visibleColumns}
        rows={records}
        stackOnMobile
        defaultSortLabel={defaultSortLabels[section]}
        pageSize={8}
      />
      {method.length > 0 && (
        <Disclosure
          summary={section === "paid-attribution" ? "About these numbers" : "How this is calculated"}
          variant="note"
        >
          <p>{method.join(" ")}</p>
        </Disclosure>
      )}
    </div>
  );
}
