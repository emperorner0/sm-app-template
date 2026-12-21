import { expect, it } from "vitest";
import {
  ASSET_CREATIVES_PER_PAGE,
  assetHref,
  assetPage,
  backLink,
  groupAssets,
  reportHref,
  type CreativeAsset,
} from "./assets";

const query = (href: string) => Object.fromEntries(new URL(href, "https://app.test").searchParams);

it("returns from the assets to Creative performance with its layout, platform and filters", () => {
  const report = { store: "s1", view: "table", channel: "google_ads", sort: "clicks", start: "2026-11-01" };
  const assets = query(assetHref(report, "meta_ads", "c1"));
  expect(assets).toMatchObject({
    view: "assets",
    channel: "meta_ads",
    entity: "c1",
    report_view: "table",
    report_channel: "google_ads",
    sort: "clicks",
  });
  expect(query(reportHref(assets))).toEqual(report);
  // All creative assets clears the creative and platform but keeps the report's to return to.
  const all = query(assetHref(assets));
  expect(all).toMatchObject({ view: "assets", report_view: "table", report_channel: "google_ads" });
  expect(all.entity).toBeUndefined();
  expect(all.channel).toBeUndefined();
  expect(query(reportHref(all))).toEqual(report);
});

it("returns to all platforms when the report had none, whichever creative's assets were opened", () => {
  const selection = JSON.stringify([
    ["meta_ads", "c1"],
    ["google_ads", "c2"],
  ]);
  const report = { store: "s1", selection };
  const assets = query(assetHref(report, "meta_ads", "c1"));
  expect(assets.channel).toBe("meta_ads");
  expect(query(reportHref(assets))).toEqual(report);
});

it("returns to the default layout when the kept layout is not one of the report's", () => {
  expect(query(reportHref({ store: "s1", view: "assets", report_view: "assets" }))).toEqual({ store: "s1" });
  expect(query(reportHref(query(assetHref({ store: "s1" }))))).toEqual({ store: "s1" });
});

const asset = (group: string, key: string, values: Partial<CreativeAsset> = {}): CreativeAsset => ({
  sm_ad_creative_asset_key: key,
  creative_group: group,
  ad_count: 1n,
  campaign_count: 1n,
  asset_count: 2n,
  source_system: "meta_ads",
  ad_creative_id: group,
  ad_id: `ad-${group}`,
  ad_campaign_id: "campaign-1",
  asset_role: "title",
  asset_pinned_position: null,
  asset_performance_label: null,
  asset_status: null,
  asset_id: null,
  asset_text: key,
  asset_image_url: null,
  asset_display_image_url: null,
  asset_video_url: null,
  asset_video_id: null,
  asset_link_url: null,
  ...values,
});

it("gathers asset rows into their creatives, in the order the creatives arrive", () => {
  const groups = groupAssets([asset("a", "1"), asset("a", "2"), asset("b", "3", { ad_count: 3n, asset_count: 40n })]);
  expect(groups.map((group) => [group.key, group.assets.map((row) => row.sm_ad_creative_asset_key)])).toEqual([
    ["a", ["1", "2"]],
    ["b", ["3"]],
  ]);
  // An ad is named only when the creative runs on exactly one.
  expect(groups[0]).toMatchObject({ adId: "ad-a", adCount: 1, assetCount: 2 });
  expect(groups[1]).toMatchObject({ adId: null, adCount: 3, assetCount: 40 });
  expect(groups[0]?.campaignId).toBeNull();
  // Performance Max and Vibe publish to a campaign, not an ad: the campaign is named when there is one.
  const [one, two] = groupAssets([
    asset("pmax", "4", { ad_count: 0n, ad_id: null }),
    asset("vibe", "5", { ad_count: 0n, ad_id: null, campaign_count: 2n }),
  ]);
  expect(one).toMatchObject({ adId: null, campaignId: "campaign-1" });
  expect(two).toMatchObject({ campaignId: null, campaignCount: 2 });
  expect(groupAssets([])).toEqual([]);
});

it("pages whole creatives and says when another page follows", () => {
  const rows = (creatives: number) => Array.from({ length: creatives }, (_, index) => asset(`c${index}`, `${index}`));
  expect(assetPage(rows(ASSET_CREATIVES_PER_PAGE))).toMatchObject({ truncated: false });
  const page = assetPage(rows(ASSET_CREATIVES_PER_PAGE + 1));
  expect(page.truncated).toBe(true);
  expect(page.creatives).toHaveLength(ASSET_CREATIVES_PER_PAGE);
});

it("returns to the creative the assets were opened from, through the asset view's own links", () => {
  const report = { store: "s1", sort: "clicks" };
  const opened = query(assetHref(report, "meta_ads", "c1", "ranked-creative-3"));
  expect(opened.report_at).toBe("ranked-creative-3");
  // All creative assets keeps the place to return to.
  const all = query(assetHref(opened));
  expect(all.report_at).toBe("ranked-creative-3");
  const back = new URL(reportHref(all), "https://app.test");
  expect(back.hash).toBe("#ranked-creative-3");
  expect(Object.fromEntries(back.searchParams)).toEqual(report);
  // Opened from the report's header, or with an anchor that is not an element id, Back goes to the top.
  expect(reportHref(query(assetHref(report)))).not.toContain("#");
  expect(reportHref({ store: "s1", view: "assets", report_at: "x y<" })).not.toContain("#");
});

it("returns an ad's assets to Multi-touch attribution's breakdown, and anything else to Creative performance", () => {
  const params = { store: "a", from: "2026-11-01", to: "2026-11-30", view: "assets", ad: "7", channel: "meta_ads" };
  expect(backLink({ ...params, back: "mta", dimension: "campaign", min: "2" })).toEqual({
    href: "/multi-touch-attribution?store=a&from=2026-11-01&to=2026-11-30&dimension=campaign&min=2#mta-ads",
    label: "Back to multi-touch attribution",
  });
  const filtered = backLink({ ...params, back: "mta", subscription: "recurring", direct: "exclude", survey: "A & B" });
  const url = new URL(filtered.href, "https://example.test");
  expect(url.searchParams.get("renewals")).toBe("include");
  expect(url.searchParams.get("direct")).toBe("exclude");
  expect(url.searchParams.get("survey")).toBe("A & B");
  expect(url.hash).toBe("#mta-ads");
  // A breakdown that is not a choice's shape is dropped; that report falls back to its default.
  expect(backLink({ ...params, back: "mta", dimension: "a b", min: "99" }).href).toBe(
    "/multi-touch-attribution?store=a&from=2026-11-01&to=2026-11-30#mta-ads",
  );
  // Back never follows a path from the URL.
  for (const back of ["//example.com", "https://example.com", "/orders", undefined]) {
    const link = backLink({ ...params, ...(back ? { back } : {}) });
    expect(link).toEqual({ href: reportHref(params), label: "Back to creative performance" });
    expect(link.href.startsWith("/creatives")).toBe(true);
  }
});
