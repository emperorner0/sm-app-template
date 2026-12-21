import { orderScope, scopeParams } from "@/lib/attribution-scope";
import { z } from "zod";
import { bq } from "@/lib/data/decode";
import { safeImageUrl } from "@/lib/image-url";
import { parseChoice, reportLink, single, withParams, type SearchParams } from "@/lib/filters";
import { CREATIVE_VIEWS } from "./filters";

export const ASSET_RELATION = "rpt_ad_creative_assets";
/** Creatives on one page of the asset view, and the most assets read for each. */
export const ASSET_CREATIVES_PER_PAGE = 12;
export const ASSETS_PER_CREATIVE = 30;
export const assetRoles = {
  video: "Video",
  image: "Image",
  title: "Headline",
  body: "Primary text",
  description: "Description",
  logo: "Logo",
  call_to_action: "Call to action",
  website_url: "Destination",
  business_name: "Business name",
  other: "Other",
};
export function assetLabel(role: string) {
  return Object.hasOwn(assetRoles, role) ? assetRoles[role as keyof typeof assetRoles] : role;
}
// The live table contains external URLs. Same-origin paths are reserved for the bundled sample assets.
const media = bq
  .string()
  .nullable()
  .transform((value) => {
    const url = safeImageUrl(value);
    return url?.startsWith("https://") ? url : null;
  });
export const AssetRow = z.object({
  sm_ad_creative_asset_key: bq.string(),
  // The platform and creative the asset belongs to (its ad, then the asset itself, when no creative ID is published).
  creative_group: bq.string(),
  // Ads and campaigns the creative runs on, and its distinct assets before the per-creative bound.
  ad_count: bq.int64(),
  campaign_count: bq.int64(),
  asset_count: bq.int64(),
  source_system: bq.string(),
  ad_creative_id: bq.string().nullable(),
  ad_id: bq.string().nullable(),
  ad_campaign_id: bq.string().nullable(),
  asset_role: bq.string(),
  asset_pinned_position: bq.string().nullable(),
  asset_performance_label: bq.string().nullable(),
  asset_status: bq.string().nullable(),
  asset_id: bq.string().nullable(),
  asset_text: bq.string().nullable(),
  asset_image_url: media,
  // The image at display size (SourceMedium's smaller copy, else the image): previews show it, Open image links the original.
  asset_display_image_url: media,
  asset_video_url: media,
  asset_video_id: bq.string().nullable(),
  asset_link_url: media,
});
export type CreativeAsset = z.output<typeof AssetRow>;

/** One creative's current assets. The same asset on several of its ads is read once. */
export type CreativeAssetGroup = {
  key: string;
  source_system: string;
  ad_creative_id: string | null;
  /** The ad, when the creative runs on exactly one. */
  adId: string | null;
  adCount: number;
  /** The campaign, for assets published to one campaign rather than to an ad (Performance Max, Vibe). */
  campaignId: string | null;
  campaignCount: number;
  /** Every distinct asset the creative has, which can be more than the page read. */
  assetCount: number;
  assets: CreativeAsset[];
};

/** Asset rows as their creatives, in the order the creatives first appear. */
export function groupAssets(rows: CreativeAsset[]): CreativeAssetGroup[] {
  return [...Map.groupBy(rows, (row) => row.creative_group)].flatMap(([key, assets]) => {
    const [first] = assets;
    if (!first) return [];
    const adCount = Number(first.ad_count);
    const campaignCount = Number(first.campaign_count);
    return {
      key,
      source_system: first.source_system,
      ad_creative_id: first.ad_creative_id,
      adId: adCount === 1 ? first.ad_id : null,
      adCount,
      campaignId: adCount === 0 && campaignCount === 1 ? first.ad_campaign_id : null,
      campaignCount,
      assetCount: Number(first.asset_count),
      assets,
    };
  });
}

/** One page of creatives from rows read for one creative more than a page holds. */
export function assetPage(rows: CreativeAsset[]) {
  const creatives = groupAssets(rows);
  return {
    creatives: creatives.slice(0, ASSET_CREATIVES_PER_PAGE),
    truncated: creatives.length > ASSET_CREATIVES_PER_PAGE,
  };
}

/** SHOP_NOW -> Shop now. */
export function humanize(value: string): string {
  const text = value.toLowerCase().replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type AssetScope = {
  storeId: string;
  channel: string;
  entity: string;
  /** One ad's assets, when another report links to them; empty for every ad. */
  ad: string;
  role: string;
  cursor: string;
};

/** The asset view's own URL parameters. The others are Creative performance's and ride along, so returning keeps them. */
export const ASSET_PARAMS = ["view", "channel", "role", "entity", "ad", "back", "cursor"];

/** Reports other than Creative performance that link to one ad's assets, and where Back returns for each. */
export const ASSET_RETURNS = ["mta"] as const;
export type AssetReturn = (typeof ASSET_RETURNS)[number];

/**
 * Creative performance's own parameters that the asset view also uses (its layout and its ad platform),
 * kept aside as `report_<name>` while the asset view owns them, so returning restores the report as it was.
 */
const REPORT_OWNED = ["view", "channel"] as const;
const stashed = (name: (typeof REPORT_OWNED)[number]) => `report_${name}`;

/** Where on Creative performance the asset view was opened from (an element's id), so Back returns there. */
const RETURN_ANCHOR = "report_at";
const ANCHOR_ID = /^[a-z][a-z0-9-]*$/;

/**
 * One platform's and creative's current assets, or all of them, from the report's parameters (store included).
 * `anchor` is the id of the element on Creative performance to come back to.
 */
export function assetHref(params: SearchParams, channel?: string | null, entity?: string | null, anchor?: string) {
  // Within the asset view the report's values are already kept aside; keep them, never the view's own.
  const fromAssets = single(params, "view") === "assets";
  const kept = Object.fromEntries(
    REPORT_OWNED.map((name) => [stashed(name), single(params, fromAssets ? stashed(name) : name) ?? null]),
  );
  return withParams("/creatives", params, {
    ...kept,
    [RETURN_ANCHOR]: anchor ?? (fromAssets ? single(params, RETURN_ANCHOR) : null) ?? null,
    view: "assets",
    channel: channel || null,
    entity: entity || null,
    ad: null,
    role: null,
    cursor: null,
  });
}

/**
 * Creative performance again, with the parameters it came with, its layout and ad platform included,
 * at the creative the asset view was opened from when there was one.
 */
export function reportHref(params: SearchParams) {
  const view = single(params, stashed("view"));
  const anchor = single(params, RETURN_ANCHOR);
  const href = withParams("/creatives", params, {
    [RETURN_ANCHOR]: null,
    view: view && (CREATIVE_VIEWS as readonly string[]).includes(view) ? view : null,
    channel: single(params, stashed("channel")) ?? null,
    ...Object.fromEntries(REPORT_OWNED.map((name) => [stashed(name), null])),
    role: null,
    entity: null,
    ad: null,
    back: null,
    cursor: null,
  });
  return anchor && ANCHOR_ID.test(anchor) ? `${href}#${anchor}` : href;
}

/**
 * Multi-touch attribution's own choices an ad's link carries, so Back restores its breakdown, each kept only when it
 * has the shape of a choice. That report checks them against its own lists again; this feature does not import it,
 * so either can be removed alone.
 */
const MTA_KEPT = { dimension: /^[a-z_]{1,40}$/, min: /^[1-9]$/ } as const;

/** Where Back goes: the report that linked to one ad's assets, else Creative performance. Never a path from the URL. */
export function backLink(params: SearchParams) {
  const from = parseChoice(params, "back", [...ASSET_RETURNS, ""], "");
  if (from !== "mta") return { href: reportHref(params), label: "Back to creative performance" };
  const kept = Object.entries(MTA_KEPT).flatMap(([name, shape]) => {
    const value = single(params, name);
    return value && shape.test(value) ? [[name, value] as const] : [];
  });
  return {
    href: `${reportLink("/multi-touch-attribution", params, { ...Object.fromEntries(kept), ...scopeParams(orderScope(params)) })}#mta-ads`,
    label: "Back to multi-touch attribution",
  };
}
