import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentPrompt } from "@/components/shell/agent-prompt";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartMemoryProvider } from "@/components/charts/chart-memory";
import { MetricChart } from "@/components/charts/metric-chart";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HOSTING_ATTRIBUTE, reportAction } from "@/lib/analytics";
import { REPORT_FILTER_FORM_ID } from "@/lib/filters";

vi.mock("next/navigation", () => ({
  usePathname: () => "/overview",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

/** jsdom's Blob has no `text()`; FileReader reads it as a browser would. */
function blobText(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** The beacons sent, as the gateway receives them. */
function beacons({ writeText = () => Promise.resolve() }: { writeText?: () => Promise<void> } = {}) {
  const sent: { url: string; body: Promise<unknown>; type: string }[] = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText },
    sendBeacon: (url: string, blob: Blob) => {
      sent.push({ url, type: blob.type, body: blobText(blob).then((text) => JSON.parse(text)) });
      return true;
    },
  });
  return { sent, bodies: () => Promise.all(sent.map((beacon) => beacon.body)) };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/overview?store=sample-store-a");
  // jsdom has no layout; give the real responsive chart a measurable container.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ width: 640, height: 256 }),
  );
});
afterEach(() => {
  document.documentElement.removeAttribute(HOSTING_ATTRIBUTE);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reportAction", () => {
  it("sends nothing unless SourceMedium hosts the app", async () => {
    const { sent } = beacons();
    reportAction({ event: "chart_table_opened" });
    expect(sent).toEqual([]);
  });

  it("names the action and the page, never the query, to the gateway's own path", async () => {
    document.documentElement.setAttribute(HOSTING_ATTRIBUTE, "sourcemedium");
    const { sent, bodies } = beacons();
    reportAction({ event: "chart_measure_switched", properties: { chart: "metric", measure: "orders" } });
    expect(sent.map(({ url, type }) => [url, type])).toEqual([["/__sm/event", "application/json"]]);
    expect(await bodies()).toEqual([
      { event: "chart_measure_switched", path: "/overview", properties: { chart: "metric", measure: "orders" } },
    ]);
  });
});

describe("in-page actions on a hosted app", () => {
  beforeEach(() => document.documentElement.setAttribute(HOSTING_ATTRIBUTE, "sourcemedium"));

  it("reports a measure switch", async () => {
    const { bodies } = beacons();
    const metric = (key: string, label: string) => ({
      key,
      label,
      series: [{ key, label, color: "red" }],
      data: [{ label: "Oct 1", [key]: 1, [`${key}__display`]: "1" }],
      plottable: true,
    });
    render(
      <TooltipProvider>
        <form id={REPORT_FILTER_FORM_ID} aria-label="Report filters" />
        <ChartMemoryProvider initial={{}}>
          <MetricChart
            param="metric"
            titleSuffix="by day"
            kind="line"
            categoryHeader="Date"
            metrics={[metric("revenue", "Net revenue"), metric("orders", "Summary orders")]}
          />
        </ChartMemoryProvider>
      </TooltipProvider>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: /^Measure:/ }), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Summary orders" }));
    expect(await bodies()).toEqual([
      { event: "chart_measure_switched", path: "/overview", properties: { chart: "metric", measure: "orders" } },
    ]);
  });

  it("reports opening a chart's table once, not pressing it again", async () => {
    const { bodies } = beacons();
    render(
      <ChartCard
        title="Orders by day"
        kind="bar"
        categoryHeader="Date"
        series={[{ key: "orders", label: "Orders", color: "red" }]}
        data={[{ label: "Oct 1", orders: 1, orders__display: "1" }]}
      />,
      { wrapper: TooltipProvider },
    );
    const table = screen.getByRole("button", { name: "View as table" });
    fireEvent.click(table);
    fireEvent.click(table);
    fireEvent.click(screen.getByRole("button", { name: "View as chart" }));
    expect(await bodies()).toEqual([{ event: "chart_table_opened", path: "/overview" }]);
  });

  function vibeCode() {
    render(
      <>
        <main>
          <header
            data-agent-page={JSON.stringify({ pathname: "/overview", title: "Overview", currency: null, filters: {} })}
          >
            <h1>Overview</h1>
          </header>
        </main>
        <AgentPrompt mode="sample" build="abc123" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Vibe code" }));
    fireEvent.change(screen.getByLabelText("Your request"), { target: { value: "PRIVATE_REQUEST_SENTINEL" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));
  }

  it("reports a copied prompt with its intent and target kind, not its text", async () => {
    const { bodies } = beacons();
    vibeCode();
    await waitFor(() => expect(screen.getByText("Prompt copied.")).toBeInTheDocument());
    const sent = await bodies();
    expect(sent).toEqual([
      { event: "prompt_copied", path: "/overview", properties: { intent: "change", target: "page" } },
    ]);
    expect(JSON.stringify(sent)).not.toContain("PRIVATE_REQUEST_SENTINEL");
  });

  it("reports nothing when the prompt could not be copied", async () => {
    const { sent } = beacons({ writeText: () => Promise.reject(new Error("denied")) });
    vibeCode();
    await waitFor(() =>
      expect(screen.getByText("Could not copy. Select the prompt above and copy it.")).toBeInTheDocument(),
    );
    expect(sent).toEqual([]);
  });
});
