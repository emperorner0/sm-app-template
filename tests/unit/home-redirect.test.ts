import { describe, expect, it, vi } from "vitest";

const redirect = vi.fn((href: string) => {
  throw new Error(`redirect ${href}`);
});
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect }));

const { default: Home } = await import("@/app/page");
const { appConfig } = await import("@/app.config");

const firstHref = appConfig.nav[0]?.href ?? "";
const lastRedirect = () => String(redirect.mock.calls.at(-1)?.[0]);

describe("home", () => {
  it("opens the first view, keeping a link's parameters", async () => {
    await expect(Home({ searchParams: Promise.resolve({ store: "democo", utm_source: "github" }) })).rejects.toThrow();
    const href = new URL(lastRedirect(), "https://app.test");
    expect(href.pathname).toBe(firstHref.split("?")[0]);
    expect(href.searchParams.get("store")).toBe("democo");
    expect(href.searchParams.get("utm_source")).toBe("github");
  });

  it("opens the first view as it is without parameters", async () => {
    await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow();
    expect(lastRedirect()).toBe(firstHref);
  });
});
