import { addDays, datesInRange, type ReportFilters } from "@/lib/filters";
import { sampleOrderRowsForDay, sampleOrderSignals } from "@/lib/sample/orders";
import { randomInt, seededRandom } from "@/lib/sample/random";
import { sampleHasSource, SAMPLE_STORE_SCALE } from "@/lib/sample/stores";
import { LIST_ROWS, modules, type CommerceModule } from "./modules";
import {
  AGE_BANDS,
  AGE_UNKNOWN,
  NO_VALUE,
  NO_WORKLIST_FILTERS,
  type Worklist,
  type WorklistFilters,
  type WorklistOption,
  type WorklistRoster,
} from "./worklist-filters";

const PRODUCTS = [
  "Everyday Tote",
  "Canvas Weekender",
  "Linen Set",
  "Travel Pouch",
  "Market Bag",
  "Cotton Throw",
  "Field Backpack",
  "Packing Cubes",
];
const VARIANTS = ["Natural", "Olive", "Sand", "Standard", "Large", "Charcoal", "30 L", "Set of 4"];
const LOCATIONS = ["Brooklyn", "Austin", "Portland", "Chicago"];
// The latest Shopify order update in each daily build, shared by the queue, its age bands and the daily backlog.
const SYNCED_AT = " 07:45:00 UTC";
const SUBJECTS = [
  "Where is my order?",
  "Return request",
  "Change shipping address",
  "Item arrived damaged",
  "Discount code not working",
  "Question about my subscription",
];
const CHANNELS = ["email", "chat", "contact_form", "instagram"];
const ASSIGNEES = ["Alex Rivera", "Sam Patel", "Jordan Lee"];
// A few records stay open for weeks, so the older age bands carry the long tail a real queue has.
const QUEUE_DAYS = [0, 1, 2, 3, 4, 5, 9, 23, 46, 120];

function inventoryPositions(store: string, today: string) {
  const random = seededRandom(`inventory|${store}|${today}`);
  return LOCATIONS.flatMap((location, site) =>
    PRODUCTS.map((product, sku) => {
      const units = sku === 0 && site === 0 ? -2 : sku === site ? 0 : randomInt(random, 1, 12 + 40 * (site + 1));
      return [`SM-${1001 + sku}`, product, location, today + " 08:00 UTC", String(units)];
    }),
  ).sort((a, b) => Number(a[4]) - Number(b[4]));
}

// Starts and cancellations reconcile to the change in active subscriptions across adjacent days.
function subscriptions(date: string) {
  const day = Date.parse(date) / 86400000;
  const active = (n: number) =>
    Math.max(100, Math.round(1100 + (n - 20000) * 0.85 + 26 * Math.sin(n / 8) + 9 * Math.sin(n / 3)));
  const change = active(day) - active(day - 1);
  const cancellations = randomInt(seededRandom("subs|" + date), 6, 17) + Math.max(0, -change);
  return { active: active(day), opening: active(day - 1), starts: cancellations + change, cancellations };
}

function monthBefore(anchor: string, months: number) {
  const date = new Date(anchor + "T00:00:00Z");
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
}
function arrivals(store: string, date: string) {
  return Math.round(
    (24 +
      13 * Math.cos(((Date.parse(date) / 86400000) * 2 * Math.PI) / 7) +
      randomInt(seededRandom(store + date), 0, 14)) *
      (SAMPLE_STORE_SCALE.get(store) ?? 0),
  );
}

function sampleQueue(module: "customer-service" | "fulfillment", storeId: string, today: string): string[][] {
  if (module === "fulfillment")
    return QUEUE_DAYS.flatMap((n) =>
      sampleOrderRowsForDay(storeId, addDays(today, -n)).flatMap((order) => {
        if (order.source_system !== "shopify" || order.order_cancelled_at || !order.order_name) return [];
        const random = seededRandom("shipping|" + order.order_key);
        if (random() > (n <= 5 ? Math.exp(-n / 1.6) : 0.06)) return [];
        const quantity = Number(order.order_cart_quantity);
        const remaining = randomInt(random, 1, quantity);
        return [
          [
            order.order_name,
            order.order_product_titles_csv ?? "Unknown",
            remaining < quantity ? "Partially fulfilled" : "Unfulfilled",
            String(remaining),
            String(n * 24 + randomInt(random, 0, 12)),
            today + SYNCED_AT,
          ],
        ];
      }),
    ).sort((a, b) => Number(b[4]) - Number(a[4]));
  return QUEUE_DAYS.map((n) => addDays(today, -n))
    .flatMap((date, n) => {
      const random = seededRandom("queue|" + storeId + date);
      const days = QUEUE_DAYS[n] ?? 0;
      return Array.from({ length: arrivals(storeId, date) }, (_, i) => {
        const age = days * 24 + randomInt(random, 0, 12);
        return random() < (days <= 4 ? Math.exp(-age / 26) : 0.03)
          ? [
              `${date.replaceAll("-", "").slice(2)}${String(i + 1).padStart(3, "0")}`,
              SUBJECTS[i % SUBJECTS.length] ?? "No subject",
              "open",
              String(age),
              i % 5 === 0 ? "high" : "normal",
              // Every seventh ticket waits for a team, so the queue shows unassigned work.
              i % 7 === 3 ? "Unknown" : (["Customer care", "Returns"][i % 2] ?? "Unknown"),
              CHANNELS[i % CHANNELS.length] ?? "email",
              i % 7 === 3 ? "Unknown" : (ASSIGNEES[i % ASSIGNEES.length] ?? "Unknown"),
            ]
          : null;
      }).filter((row): row is string[] => row !== null);
    })
    .sort((a, b) => Number(b[3]) - Number(a[3]));
}

const queueAge = (worklist: "customer-service" | "fulfillment", row: string[]) =>
  Number(row[worklist === "fulfillment" ? 4 : 3]);
/** A sample text value against a filter value; NO_VALUE matches a record without one. */
const matches = (raw: string | undefined, value: string | null) =>
  value === null || (value === NO_VALUE ? raw === "Unknown" : raw === value);

/** The worklist filters over the sample records, as bigquery.ts applies them over the warehouse's. */
function sampleWorklist(worklist: Worklist, rows: string[][], filters: WorklistFilters) {
  const search = filters.search?.toLowerCase() ?? null;
  return rows.filter((row) => {
    if (worklist !== "inventory") {
      const band = AGE_BANDS.find((candidate) => candidate.key === filters.age);
      const age = queueAge(worklist, row);
      if (filters.age === AGE_UNKNOWN.key && !Number.isNaN(age)) return false;
      if (band && !(age >= band.from && (band.below === null || age < band.below))) return false;
    }
    if (worklist === "fulfillment") {
      const name = row[0]?.toLowerCase() ?? "";
      return (
        (!filters.status || row[2] === (filters.status === "partial" ? "Partially fulfilled" : "Unfulfilled")) &&
        (search === null || name.startsWith(search) || name.startsWith("#" + search))
      );
    }
    if (worklist === "customer-service")
      return (
        matches(row[4], filters.priority) &&
        matches(row[5], filters.team) &&
        matches(row[6], filters.channel) &&
        (search === null || row[0] === filters.search || (row[1] ?? "").toLowerCase().includes(search))
      );
    const sku = filters.sku?.trim().toLowerCase() ?? null;
    return (
      matches(row[2], filters.location) &&
      (sku === null || (row[0]?.trim().toLowerCase() ?? "") === sku) &&
      (search === null || [row[0], row[1]].some((text) => (text ?? "").toLowerCase().includes(search)))
    );
  });
}

/** The first list's length of matching records, each with the match count and, for a queue, its source link (none in samples). */
function worklistPage(rows: string[][], link: boolean) {
  return rows.slice(0, LIST_ROWS).map((row) => [...row, String(rows.length), ...(link ? ["Unknown"] : [])]);
}

/** The sample's team, channel, priority and location values, as queryWorklistOptions counts them. */
export function sampleWorklistOptions(worklist: Worklist, filters: ReportFilters, today: string): WorklistOption[] {
  const { storeId } = filters;
  if (!sampleHasSource(storeId, modules[worklist].table)) return [];
  const count = (roster: WorklistRoster, values: (string | undefined)[]) => {
    const counts = new Map<string | null, bigint>();
    for (const raw of values) {
      const value = raw === undefined || raw === "Unknown" ? null : raw;
      counts.set(value, (counts.get(value) ?? 0n) + 1n);
    }
    return [...counts]
      .map(([value, records]) => ({ roster, value, records }))
      .sort((a, b) =>
        a.records === b.records ? String(a.value).localeCompare(String(b.value)) : a.records > b.records ? -1 : 1,
      );
  };
  if (worklist === "customer-service") {
    const queue = sampleQueue(worklist, storeId, today);
    return [
      ...count(
        "channel",
        queue.map((row) => row[6]),
      ),
      ...count(
        "priority",
        queue.map((row) => row[4]),
      ),
      ...count(
        "team",
        queue.map((row) => row[5]),
      ),
    ];
  }
  if (worklist === "inventory")
    return count(
      "location",
      inventoryPositions(storeId, today).map((row) => row[2]),
    );
  return [];
}

// Closed tickets created in the period that their help desk never stamped with a close time.
function closedWithoutCloseTime(storeId: string, days: string[]) {
  return String(Math.floor(days.reduce((sum, day) => sum + arrivals(storeId, day), 0) * 0.02));
}

export function sampleCommerceRows(
  module: CommerceModule,
  filters: ReportFilters,
  today: string,
  worklist: WorklistFilters = NO_WORKLIST_FILTERS,
): string[][] {
  const { storeId, range } = filters;
  if (!sampleHasSource(storeId, modules[module].table)) return [];
  const days = datesInRange(range)
    .filter((day) => day <= today)
    .reverse();
  switch (module) {
    case "service-age":
    case "fulfillment-age": {
      const shipping = module === "fulfillment-age";
      const queue = sampleQueue(shipping ? "fulfillment" : "customer-service", storeId, today);
      const band = (hours: number) => AGE_BANDS.find(({ below }) => below === null || hours < below)?.label;
      return AGE_BANDS.flatMap(({ label }) => {
        const open = queue.filter(
          (r) => band(queueAge(shipping ? "fulfillment" : "customer-service", r)) === label,
        ).length;
        return open
          ? [
              [
                label,
                String(open),
                String(queue.length),
                ...(shipping
                  ? [
                      today + SYNCED_AT,
                      queue[0]?.[4] ?? "Unknown",
                      String(queue.reduce((sum, r) => sum + Number(r[3]), 0)),
                      String(queue.filter((r) => r[2] === "Partially fulfilled").length),
                    ]
                  : [queue[0]?.[3] ?? "Unknown", String(queue.filter((r) => r[5] === "Unknown").length)]),
              ],
            ]
          : [];
      });
    }
    case "fulfillment-history":
    case "support-history":
      return days.map((day) => {
        const queue = sampleQueue(module === "fulfillment-history" ? "fulfillment" : "customer-service", storeId, day);
        return [day, String(queue.length), day + SYNCED_AT, ...(module === "support-history" ? ["1", "1"] : [])];
      });
    case "closed-tickets": {
      const gaps = closedWithoutCloseTime(storeId, days);
      return days.map((date) => [date, String(arrivals(storeId, addDays(date, -1))), gaps]);
    }
    case "subscriber-movement":
      return days.map((date) => {
        const d = subscriptions(date);
        return [
          date,
          // Sixty extra subscriptions belong to already active people in the sample.
          String(d.active - 60),
          String(Math.max(0, d.starts - 3)),
          "2",
          String(d.cancellations - 3),
          "2",
        ];
      });
    case "stock-cover": {
      const stock = inventoryPositions(storeId, today);
      const sales = new Map<string, number>();
      for (let i = 1; i <= 28; i++)
        for (const order of sampleOrderRowsForDay(storeId, addDays(today, -i))) {
          if (order.is_order_sm_valid === "true" && order.order_product_titles_csv) {
            // The sample's stock is Shopify's. Amazon ships its own, so its sales show beside cover.
            const key = order.source_system + "|" + order.order_product_titles_csv;
            sales.set(key, (sales.get(key) ?? 0) + Number(order.order_cart_quantity));
          }
        }
      return PRODUCTS.map((product, i) => {
        const units = stock.filter((r) => r[1] === product).reduce((sum, r) => sum + Number(r[4]), 0);
        const sold = sales.get("shopify|" + product) ?? 0;
        return [
          product,
          VARIANTS[i] ?? "SM-" + (1001 + i),
          String(units),
          String(sold),
          String(sales.get("amazon|" + product) ?? 0),
          sold ? ((Math.max(0, units) * 28) / sold).toFixed(1) : "Unknown",
          "Since window start",
        ];
      }).sort(
        (a, b) =>
          (Number.isFinite(Number(a[5])) ? Number(a[5]) : Infinity) -
          (Number.isFinite(Number(b[5])) ? Number(b[5]) : Infinity),
      );
    }
    case "renewal-stock": {
      if (!sampleHasSource(storeId, "dim_subscriptions") || !sampleHasSource(storeId, "obt_subscriptions")) return [];
      return sampleCommerceRows("stock-cover", filters, today)
        .map(([product = "Unknown", variant = "Unknown", available = "Unknown"], i) => {
          const due = 18 + i * 14;
          return [
            product,
            variant,
            String(due),
            available,
            available === "Unknown" ? "Unknown" : String(Math.max(0, due - Number(available))),
            addDays(today, 1 + i),
            inventoryPositions(storeId, today).find((row) => row[1] === product)?.[0] ?? "Unknown",
          ];
        })
        .concat([["Retired gift set", "Unknown", "5", "Unknown", "Unknown", addDays(today, 3), "Unknown"]])
        .sort((a, b) => {
          const rank = (row: string[]) => (row[4] === "Unknown" ? 0.5 : Number(row[4]));
          return rank(b) - rank(a) || String(a[5]).localeCompare(String(b[5]));
        });
    }
    case "subscriber-cohorts":
      return Array.from({ length: 18 }, (_, i) => {
        const size = 94 + i * 7;
        return [
          monthBefore(today, i + 1),
          String(size),
          ...[1, 2, 3, 6, 12].map((age) =>
            age <= i ? (100 * Math.max(0.25, 0.94 - age * 0.048 + (i % 3) * 0.012)).toFixed(1) : "Unknown",
          ),
        ];
      });
    case "cancel-reasons": {
      const activeEnds = days.reduce((sum, d) => sum + subscriptions(d).cancellations - 2, 0);
      const surplus = Math.floor(activeEnds * 0.55);
      const price = Math.floor(activeEnds * 0.27);
      return activeEnds
        ? [
            ["Too much product", "Everyday Tote", "SM-1001", "1 month", String(surplus)],
            ["Price", "Linen Set", "SM-1003", "2 months", String(price)],
            [
              "Reason unknown",
              "Travel Pouch",
              "SM-1004",
              "1 month",
              String(activeEnds - surplus - price + 2 * days.length),
            ],
          ].sort((a, b) => Number(b[4]) - Number(a[4]))
        : [];
    }
    case "mrr-exposure":
      return [["USD", "Recharge", String(subscriptions(today).active * 30), "0", String(12 * 30), "3", "2"]];
    case "collections": {
      if (!days.length) return [];
      const first = days.reduce((n, d) => n + subscriptions(d).starts, 0);
      const recurring = days.reduce((n, d) => n + Math.floor(subscriptions(d).active / 30), 0);
      return [
        ["USD", "first_order", String(first), String(first * 35)],
        ["USD", "recurring", String(recurring), String(recurring * 30)],
      ];
    }
    case "billing-queue": {
      const failures = ["Card declined", "Insufficient funds", "Expired card"];
      const failed = Array.from({ length: 7 }, (_, i) => [
        "Failed",
        "CH-" + (3027 - i),
        addDays(today, -1 - i * 4),
        "USD",
        String([48, 35, 70][i % 3]),
        failures[i % 3] ?? "Unknown",
        i < 3 ? addDays(today, 1 + i) + " 10:00 UTC" : "Unknown",
      ]);
      const scheduled = Array.from({ length: 30 }, (_, d) => addDays(today, d)).flatMap((due) =>
        Array.from({ length: randomInt(seededRandom("billing|" + storeId + due), 3, 9) }, (_, i) => [
          "Scheduled",
          "CH-" + due.replaceAll("-", "") + "-" + (i + 1),
          due,
          "USD",
          String([35, 48, 70][i % 3]),
          "Unknown",
          "Unknown",
        ]),
      );
      // Totals count every charge in a status before each list stops at 50.
      const totals = (list: string[][]) => [String(list.length), "USD:" + list.reduce((n, r) => n + Number(r[4]), 0)];
      return [
        ...failed.map((row) => [...row, ...totals(failed)]),
        ...scheduled.slice(0, 50).map((row) => [...row, ...totals(scheduled)]),
      ];
    }
    case "first-renewal":
      return Array.from({ length: 8 }, (_, i) => {
        const eligible = 120 + i * 4,
          renewed = Math.round(eligible * (0.79 + (i % 3) * 0.04));
        return [monthBefore(today, i + 4), String(eligible), String(renewed), ((100 * renewed) / eligible).toFixed(1)];
      });
    case "cohort-value":
      return Array.from({ length: 8 }, (_, i) => [
        monthBefore(today, i + 4),
        "USD",
        String(120 + i * 4),
        (90 + (i % 4) * 8.5).toFixed(2),
      ]);
    case "service-quality": {
      if (!days.length) return [];
      const closed = days.reduce((sum, d) => sum + arrivals(storeId, addDays(d, -1)), 0),
        gaps = closedWithoutCloseTime(storeId, days);
      return [
        ["Care", "email", Math.floor(closed * 0.65), 0.78, "12.3", 0.41, "4.6", 0.24],
        ["Returns", "chat", closed - Math.floor(closed * 0.65), 0.92, "2.1", 0.63, "4.3", 0.3],
      ].map(([team, channel, n, handled, median, oneTouch, csat, responded]) => {
        const count = Number(n);
        const responses = Math.floor(count * Number(responded));
        return [
          "Gorgias",
          String(team),
          String(channel),
          String(count),
          String(Math.floor(count * Number(handled))),
          String(median),
          ((100 * Math.round(count * Number(oneTouch))) / count || 0).toFixed(1),
          String(csat),
          String(responses),
          ((100 * responses) / count || 0).toFixed(1),
          gaps,
        ];
      });
    }
    case "first-reply": {
      if (!days.length) return [];
      const opened = days.reduce((sum, d) => sum + arrivals(storeId, d), 0),
        email = Math.floor(opened * 0.65);
      return [
        ["Gorgias", "email", String(email), String(Math.floor(email * 0.9)), "2.4", "93.5"],
        ["Gorgias", "chat", String(opened - email), String(Math.floor((opened - email) * 0.95)), "0.2", "98.8"],
      ];
    }
    case "journeys": {
      const rows: string[][] = [];
      for (const day of days)
        for (const order of sampleOrderRowsForDay(storeId, day)) {
          if (order.sm_channel !== "online_dtc" || order.is_order_sm_valid !== "true") continue;
          const random = seededRandom("journey|" + order.order_key);
          const cohort =
            order.sm_order_type === "first" ? "First purchase" : random() < 0.4 ? "Repeat recurring" : "Repeat other";
          const { primary, survey, code } = sampleOrderSignals(order);
          const measured = random() < (cohort === "Repeat recurring" ? 0.18 : 0.72);
          const first = random() < 0.5 ? "paid_social" : "organic_search";
          const last = random() < 0.25 ? "affiliate" : first;
          const path = measured ? [...new Set([first, ...(random() < 0.24 ? ["influencer"] : []), last])] : ["Unknown"];
          const lag = random();
          for (const [i, channel] of path.entries()) {
            const counted = i === 0;
            rows.push([
              cohort,
              measured ? "Comparable" : "No channel credit",
              measured ? first : "Unknown",
              measured ? last : "Unknown",
              channel,
              primary,
              ...[
                counted,
                measured && channel === first,
                measured ? 1 / path.length : 0,
                measured && channel === last,
                measured && channel !== first && channel !== last,
                counted && first === last && path.length > 1,
                counted && measured && lag < 0.55,
                counted && measured && lag > 0.8,
                counted && measured,
                counted && survey,
                counted && code,
              ].map((n) => String(Number(n))),
              order.order_key ?? "",
              order.order_processed_at_local_datetime ?? "",
            ]);
          }
        }
      return rows;
    }
    case "paid-attribution":
      return days.length
        ? [
            ["meta_ads", "Everyday collection", "Tote in motion", "Ad", "94", "12", "6", "5.5", "5"],
            ["google_ads", "Branded search", "Store name", "Brand", "42", "8", "0", "0", "0"],
          ].map((row) => [...row.map((v, i) => (i >= 4 ? String(Number(v) * days.length) : v)), "2", "1", "1"])
        : [];
    case "model-comparison": {
      if (!days.length) return [];
      const totals = new Map<string, number[]>();
      for (const row of sampleCommerceRows("journeys", filters, today)) {
        if (row[1] !== "Comparable") continue;
        const channel = row[4] ?? "Unknown";
        const [first = 0, last = 0] = totals.get(channel) ?? [];
        totals.set(channel, [first + Number(row[7]), last + Number(row[9])]);
      }
      return [...totals].flatMap(([channel, [first, last]]) =>
        first || last ? [[channel, String(first), String(last)]] : [],
      );
    }
    case "shipping-speed": {
      const weeks = new Map<string, number>();
      for (const day of days) {
        const start = addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
        const n = sampleOrderRowsForDay(storeId, day).filter(
          (o) => o.source_system === "shopify" && o.is_order_sm_valid === "true",
        ).length;
        weeks.set(start, (weeks.get(start) ?? 0) + n);
      }
      return [...weeks].map(([week, n]) => {
        const timing = seededRandom("shipping-time|" + storeId + week);
        const shipped = Math.floor(n * 0.86),
          delivered = Math.floor(n * 0.65);
        return [
          week,
          String(n),
          String(shipped),
          shipped ? (10 + timing() * 6).toFixed(1) : "Unknown",
          String(delivered),
          delivered ? (34 + timing() * 12).toFixed(1) : "Unknown",
          shipped ? (90 + timing() * 8).toFixed(1) : "Unknown",
        ];
      });
    }
    case "subscriptions":
      return days.map((date) => {
        const day = subscriptions(date);
        return [date, String(day.active), String(day.starts), String(day.cancellations - 2), "2", String(day.opening)];
      });
    case "subscription-list":
      return days
        .flatMap((date) =>
          Array.from({ length: subscriptions(date).starts }, (_, i) => [
            `SUB-${date.replaceAll("-", "")}-${i + 1}`,
            "active",
            `${date} ${String(18 - Math.floor(i / 3)).padStart(2, "0")}:00 UTC`,
          ]),
        )
        .slice(0, 100);
    case "inventory": {
      // Shopify reports on hand and committed; incoming stays blank for the locations that do not receive transfers.
      const positions = inventoryPositions(storeId, today).map((row, i) => {
        const available = Number(row[4]);
        const committed = Math.max(0, (i * 7) % 5);
        return [
          ...row,
          String(available + committed),
          String(committed),
          i % 3 === 0 ? String((i % 4) * 12) : "Unknown",
        ];
      });
      return worklistPage(sampleWorklist("inventory", positions, worklist), false);
    }
    case "inventory-totals": {
      const positions = inventoryPositions(storeId, today);
      return [
        [
          String(positions.reduce((n, p) => n + Number(p[4]), 0)),
          String(positions.filter((p) => Number(p[4]) <= 0).length),
          String(positions.length),
          today + " 08:00 UTC",
          today + " 08:00 UTC",
          "0",
          "0",
        ],
      ];
    }
    case "inventory-locations": {
      const positions = inventoryPositions(storeId, today);
      return LOCATIONS.map((site) => [
        site,
        String(positions.filter((p) => p[2] === site).reduce((n, p) => n + Number(p[4]), 0)),
      ]).sort((a, b) => Number(b[1]) - Number(a[1]));
    }
    case "ticket-arrivals":
      return days.map((date) => [date, String(arrivals(storeId, date))]);
    case "attribution": {
      const channels = new Map<string, number>();
      for (const date of days)
        for (const order of sampleOrderRowsForDay(storeId, date)) {
          if (order.is_order_sm_valid !== "true") continue;
          const { primary: channel } = sampleOrderSignals(order);
          channels.set(channel, (channels.get(channel) ?? 0) + 1);
        }
      return [...channels].sort((a, b) => b[1] - a[1]).map(([channel, count]) => [channel, String(count)]);
    }
    case "customer-service":
    case "fulfillment":
      return worklistPage(sampleWorklist(module, sampleQueue(module, storeId, today), worklist), true);
  }
}
