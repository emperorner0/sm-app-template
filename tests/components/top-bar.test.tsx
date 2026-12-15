import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TopBar } from "@/components/shell/top-bar";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { Viewer } from "@/lib/auth/authenticate";
import { DEMO_EXIT_PATH } from "@/lib/analytics";

const demoVisitor = {
  kind: "sourcemedium",
  access: "public",
  organizationId: "demo-org",
  userId: null,
  email: null,
  name: null,
} as const satisfies Viewer;

beforeEach(() => {
  // The sidebar asks whether it is on a phone; jsdom has no media queries.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })),
  );
});
afterEach(() => vi.unstubAllGlobals());

function topBar(viewer: Viewer) {
  render(
    <SidebarProvider>
      <TopBar mode="live" viewer={viewer} />
    </SidebarProvider>,
  );
}

it("offers a public demo visitor a walkthrough through the hosting gateway's way out", () => {
  topBar(demoVisitor);
  expect(screen.getByRole("link", { name: "Book a walkthrough" })).toHaveAttribute("href", DEMO_EXIT_PATH);
});

it("offers no walkthrough to anyone else", () => {
  topBar({ kind: "public" });
  expect(screen.queryByRole("link", { name: "Book a walkthrough" })).toBeNull();
});
