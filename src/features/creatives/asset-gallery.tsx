import Link from "next/link";
import { Suspense } from "react";
import { CardImage } from "@/components/patterns/card-image";
import { DataRegion } from "@/components/patterns/data-region";
import { LoadingState } from "@/components/patterns/data-states";
import { SelectFilter } from "@/components/patterns/select-filter";
import { TypedFilters } from "@/components/patterns/typed-filters";
import { ReportPage } from "@/components/shell/report-page";
import { PlatformMark } from "@/components/patterns/platform-mark";
import { Card, CardContent } from "@/components/ui/card";
import { adPlatformLabel } from "@/lib/ad-platforms";
import {
  REPORT_FILTER_FORM_ID,
  SHARED_FILTERS,
  parseAdPlatform,
  parseChoice,
  reportLink,
  single,
  withParams,
  type SearchParams,
} from "@/lib/filters";
import {
  ASSET_PARAMS,
  ASSET_RELATION,
  ASSET_RETURNS,
  assetHref,
  assetLabel,
  assetRoles,
  humanize,
  reportHref,
  type CreativeAsset,
  type CreativeAssetGroup,
} from "./assets";
import { AssetVideo } from "@/components/patterns/asset-video";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getCreativeAssets } from "./queries";

const linkStyle = "w-fit text-sm font-medium underline underline-offset-4";
// Wider than the shared card grid: a card holds a whole creative, its media beside its copy.
const galleryStyles = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] items-start gap-4";
const MEDIA_ROLES = ["video", "image", "logo"];
const DESTINATION_ROLE = "website_url";
const ROLE_ORDER = Object.keys(assetRoles);
const roleRank = (role: string) => (ROLE_ORDER.includes(role) ? ROLE_ORDER.indexOf(role) : ROLE_ORDER.length);
const ASSET_NOTES = [
  ["asset_pinned_position", "Pinned position"],
  ["asset_performance_label", "Platform rating"],
  ["asset_status", "Platform status"],
] as const;

/** A destination as its host and path: the query string is tracking, and the link keeps it. */
function destinationLabel(href: string) {
  const url = URL.parse(href);
  return url ? `${url.host}${url.pathname === "/" ? "" : url.pathname}` : href;
}

const assetNotes = (asset: CreativeAsset) =>
  ASSET_NOTES.flatMap(([field, label]) => (asset[field] ? [`${label}: ${asset[field]}`] : [])).join(" · ");

/** The platform's notes on one asset, unless the card already says them once for every asset (`shared`). */
function AssetNotes({ asset, shared }: { asset: CreativeAsset; shared: string }) {
  const notes = assetNotes(asset);
  if (!notes || notes === shared) return null;
  return <p className="text-xs text-muted-foreground">{notes}</p>;
}

function AssetMedia({ asset, shared }: { asset: CreativeAsset; shared: string }) {
  const image = asset.asset_image_url;
  const shown = asset.asset_display_image_url ?? image;
  const video = asset.asset_video_url;
  const label = asset.asset_text || assetLabel(asset.asset_role);
  const preview = shown && (
    <CardImage
      src={shown}
      alt={label}
      className="aspect-video object-contain"
      fallback={<span className="p-4 text-sm text-muted-foreground">Preview unavailable</span>}
    />
  );
  return (
    <figure className="min-w-0 space-y-1">
      {(video || preview) && (
        <div className="overflow-hidden rounded-md border bg-muted">
          {video ? (
            <AssetVideo
              src={video}
              poster={shown}
              label={label}
              className="aspect-video w-full bg-muted object-contain"
              fallback={
                <>
                  {preview}
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    Inline playback unavailable. Try Open video.
                  </p>
                </>
              }
            />
          ) : (
            preview
          )}
        </div>
      )}
      <figcaption className="space-y-1 text-xs text-muted-foreground">
        <p>
          {assetLabel(asset.asset_role)}
          {asset.asset_video_id && ` · Video ID ${asset.asset_video_id}`}
          {!asset.asset_video_id && asset.asset_id && ` · Asset ID ${asset.asset_id}`}
          {asset.asset_role === "video" && !video && " · Playback URL unavailable"}
        </p>
        <AssetNotes asset={asset} shared={shared} />
        <p className="flex flex-wrap gap-3">
          {video && (
            <a className={linkStyle} href={video} target="_blank" rel="noreferrer">
              Open video
            </a>
          )}
          {image && (
            <a className={linkStyle} href={image} target="_blank" rel="noreferrer">
              Open image
            </a>
          )}
        </p>
      </figcaption>
    </figure>
  );
}

/** One creative as the ad it makes: its media, then its copy by kind, then where it sends people. */
function CreativeAssetCard({ creative }: { creative: CreativeAssetGroup }) {
  const media = creative.assets.filter((asset) => MEDIA_ROLES.includes(asset.asset_role));
  const copy = creative.assets.filter(
    (asset) => !MEDIA_ROLES.includes(asset.asset_role) && asset.asset_role !== DESTINATION_ROLE && asset.asset_text,
  );
  const copyRoles = [...new Set(copy.map((asset) => asset.asset_role))].sort((a, b) => roleRank(a) - roleRank(b));
  const destinations = [...new Set(creative.assets.flatMap((asset) => asset.asset_link_url ?? []))];
  const unread = creative.assetCount - creative.assets.length;
  // Notes every asset carries alike (a whole ad pending review) are said once, under the creative's name.
  const notes = new Set([...media, ...copy].map(assetNotes));
  const shared = notes.size === 1 && media.length + copy.length > 1 ? [...notes].join("") : "";
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0">
      <CardContent className="space-y-4 p-4 wrap-anywhere">
        <header className="space-y-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <PlatformMark platform={creative.source_system} />
            {adPlatformLabel(creative.source_system)}
            {creative.ad_creative_id && ` creative ${creative.ad_creative_id}`}
          </h2>
          {creative.adId && <p className="text-xs text-muted-foreground">Ad {creative.adId}</p>}
          {creative.adCount > 1 && <p className="text-xs text-muted-foreground">Runs on {creative.adCount} ads</p>}
          {shared && <p className="text-xs text-muted-foreground">{shared}</p>}
        </header>
        {media.length > 0 && (
          <div className={media.length > 1 ? "grid grid-cols-2 gap-3" : undefined}>
            {media.map((asset) => (
              <AssetMedia key={asset.sm_ad_creative_asset_key} asset={asset} shared={shared} />
            ))}
          </div>
        )}
        {copyRoles.map((role) => (
          <section key={role} className="space-y-1">
            <h3 className="text-xs font-medium text-muted-foreground">{assetLabel(role)}</h3>
            <ul className="space-y-2">
              {copy
                .filter((asset) => asset.asset_role === role)
                .map((asset) => (
                  <li key={asset.sm_ad_creative_asset_key}>
                    <p className={role === "title" ? "font-medium" : "text-sm"}>
                      {role === "call_to_action" ? humanize(asset.asset_text ?? "") : asset.asset_text}
                    </p>
                    <AssetNotes asset={asset} shared={shared} />
                  </li>
                ))}
            </ul>
          </section>
        ))}
        {destinations.length > 0 && (
          <section className="space-y-1">
            <h3 className="text-xs font-medium text-muted-foreground">{assetLabel(DESTINATION_ROLE)}</h3>
            <ul className="space-y-1">
              {destinations.map((href) => (
                <li key={href}>
                  <a className={linkStyle} href={href} target="_blank" rel="noreferrer">
                    {destinationLabel(href)}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {unread > 0 && (
          <p className="text-xs text-muted-foreground">
            {unread} more {unread === 1 ? "asset" : "assets"} not shown. Choose an asset type to narrow them.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Multi-touch attribution's own choices an ad's link carries, so Back restores its breakdown. */
const MTA_KEPT = ["dimension", "min"] as const;
/** The longest ad ID the view reads from its URL; platform IDs are far shorter. */
const MAX_AD_ID_CHARS = 200;

/** Where Back goes: the report that linked to one ad's assets, else Creative performance. Never a path from the URL. */
function backLink(params: SearchParams) {
  const from = parseChoice(params, "back", [...ASSET_RETURNS, ""], "");
  if (from !== "mta") return { href: reportHref(params), label: "Back to creative performance" };
  const kept = MTA_KEPT.flatMap((name) => {
    const value = single(params, name);
    return value ? [[name, value] as const] : [];
  });
  return {
    href: `${reportLink("/multi-touch-attribution", params, Object.fromEntries(kept))}#mta-ads`,
    label: "Back to multi-touch attribution",
  };
}

export function AssetGallery({ params }: { params: SearchParams }) {
  const entity = single(params, "entity") ?? "";
  const ad = (single(params, "ad") ?? "").slice(0, MAX_AD_ID_CHARS);
  const channel = parseAdPlatform(params, "channel") ?? "";
  const role = single(params, "role") ?? "";
  const cursor = single(params, "cursor") ?? "";
  return (
    <ReportPage
      title="Creative assets"
      back={backLink(params)}
      description="Each creative's current images, videos, copy and destinations, as the ad platforms publish them."
      pathname="/creatives"
      dates={false}
      params={params}
      agentFilters={{ channel, role }}
      agentOmissions={[...(entity ? ["Selected creative identity"] : []), ...(ad ? ["Selected ad identity"] : [])]}
      sources={[
        {
          relation: ASSET_RELATION,
          scope: "Current asset inventory for the selected store, independent of delivery dates and spend.",
        },
      ]}
    >
      {({ filters: { storeId }, params: applied, today, timeZone }) => {
        const scope = { storeId, entity, ad, channel, role, cursor };
        // Creative performance's own choices, which Find assets submits unchanged; the filter bar carries the rest.
        const carried = Object.keys(applied).flatMap((name) => {
          const value = single(applied, name);
          const own = ASSET_PARAMS.includes(name) || (SHARED_FILTERS as readonly string[]).includes(name);
          return value === undefined || own ? [] : [{ name, value }];
        });
        return (
          <>
            {(entity || ad || channel || role || cursor) && (
              <Link prefetch={false} className={linkStyle} href={assetHref(applied)}>
                All creative assets
              </Link>
            )}
            <input type="hidden" form={REPORT_FILTER_FORM_ID} name="view" value="assets" />
            {carried.map(({ name, value }) => (
              <input key={name} type="hidden" form={REPORT_FILTER_FORM_ID} name={name} value={value} />
            ))}

            {channel && <input type="hidden" form={REPORT_FILTER_FORM_ID} name="channel" value={channel} />}
            <div className="flex flex-wrap items-end gap-4">
              <SelectFilter
                name="role"
                label="Asset type"
                value={role}
                options={[
                  { value: "", label: "All types" },
                  ...Object.entries(assetRoles).map(([value, label]) => ({ value, label })),
                ]}
              />
              <TypedFilters className="contents">
                <label htmlFor="asset-creative-id" className="grid gap-1 text-sm font-medium">
                  Creative ID
                  <Input
                    key={entity}
                    id="asset-creative-id"
                    form={REPORT_FILTER_FORM_ID}
                    name="entity"
                    defaultValue={entity}
                    placeholder="All creatives"
                  />
                </label>
                <Button type="submit" variant="outline" form={REPORT_FILTER_FORM_ID}>
                  Find assets
                </Button>
              </TypedFilters>
              {channel && <p className="text-sm text-muted-foreground">{adPlatformLabel(channel)}</p>}
            </div>
            <Suspense
              key={JSON.stringify(scope)}
              fallback={<LoadingState variant="grid" label="Loading creative assets" />}
            >
              <DataRegion
                timestamp={timeZone}
                load={() => getCreativeAssets(scope, today)}
                isEmpty={(data) => !data.creatives.length}
                emptyMessage={
                  ad
                    ? "The ad platform has published no assets for this ad."
                    : "No published assets match this selection."
                }
              >
                {({ creatives, truncated }) => (
                  <>
                    <ul aria-label="Creative assets" className={galleryStyles}>
                      {creatives.map((creative) => (
                        <li key={creative.key} className="min-w-0">
                          <CreativeAssetCard creative={creative} />
                        </li>
                      ))}
                    </ul>
                    {truncated && (
                      <Link
                        prefetch={false}
                        className={linkStyle}
                        href={withParams("/creatives", params, {
                          store: storeId,
                          cursor: creatives.at(-1)?.key ?? null,
                        })}
                      >
                        Next creatives
                      </Link>
                    )}
                  </>
                )}
              </DataRegion>
            </Suspense>
          </>
        );
      }}
    </ReportPage>
  );
}
