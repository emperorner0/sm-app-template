import type { AgentIntentId, agentTargetKind } from "@/lib/agent-prompt";

/**
 * In-page actions a SourceMedium-hosted app reports for product analytics.
 *
 * Page loads, navigations and exports need nothing here: SourceMedium's
 * hosting gateway sees those requests. These are the actions that make no
 * request. Each goes to the gateway's `/__sm/event` on this app's own origin,
 * which accepts only these events with short slug values and attributes them
 * to the viewer itself, so nothing here names anyone. An app SourceMedium does
 * not host (a local run, a self-hosted copy) sends nothing: the root layout
 * marks hosting with `data-sm-hosting`. Every value is a short lowercase slug,
 * such as a measure's key: the gateway refuses anything else.
 */
export type AppAction =
  | { event: "prompt_copied"; properties: { intent: AgentIntentId; target: ReturnType<typeof agentTargetKind> } }
  | { event: "chart_measure_switched"; properties: { chart: string; measure: string } }
  | { event: "chart_table_opened" };

export const HOSTING_ATTRIBUTE = "data-sm-hosting";
const EVENT_PATH = "/__sm/event";
/** On the public demo, the gateway records the click and opens SourceMedium's request-a-demo page. */
export const DEMO_EXIT_PATH = "/__sm/out/request-demo";

export function reportAction(action: AppAction): void {
  if (typeof document === "undefined" || document.documentElement.getAttribute(HOSTING_ATTRIBUTE) !== "sourcemedium")
    return;
  const body = JSON.stringify({
    event: action.event,
    path: window.location.pathname,
    ...("properties" in action ? { properties: action.properties } : {}),
  });
  try {
    navigator.sendBeacon(EVENT_PATH, new Blob([body], { type: "application/json" }));
  } catch {
    // Analytics never interrupts the viewer.
  }
}
