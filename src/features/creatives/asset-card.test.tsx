import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CreativeAssetCard } from "./asset-gallery";
import { groupAssets, type CreativeAsset } from "./assets";

const asset = (key: string, role: string, values: Partial<CreativeAsset> = {}): CreativeAsset => ({
  sm_ad_creative_asset_key: key,
  creative_group: "google_ads|g1",
  ad_count: 0n,
  campaign_count: 1n,
  asset_count: 3n,
  source_system: "google_ads",
  ad_creative_id: "g1",
  ad_id: null,
  ad_campaign_id: "c9",
  asset_role: role,
  asset_pinned_position: null,
  asset_performance_label: null,
  asset_status: null,
  asset_id: null,
  asset_text: null,
  asset_image_url: null,
  asset_display_image_url: null,
  asset_video_url: null,
  asset_video_id: null,
  asset_link_url: null,
  ...values,
});

it("shows every asset the platform publishes, by its ID when it comes without text or media", () => {
  const [creative] = groupAssets([
    asset("1", "image", { asset_id: "img-1", asset_text: "Summer hero" }),
    asset("2", "image", { asset_id: "img-2" }),
    asset("3", "call_to_action", { asset_id: "cta-3" }),
  ]);
  if (!creative) throw new Error("no creative");
  render(<CreativeAssetCard creative={creative} />);
  expect(screen.getByText("Campaign c9")).toBeVisible();
  expect(screen.getByText("Summer hero")).toBeVisible();
  expect(screen.getByText("Image · Asset ID img-1")).toBeVisible();
  expect(screen.getByText("Image · Asset ID img-2")).toBeVisible();
  expect(screen.getByText("Text unavailable · Asset ID cta-3")).toBeVisible();
  expect(screen.queryByText(/not shown/)).toBeNull();
});
