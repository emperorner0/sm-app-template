import { adMovement } from "@/lib/ad-totals";
import { campaignRatios, type CampaignRow } from "./queries";

export const MOVEMENTS = {
  investigate: "Spend up, ROAS down",
  expanding: "Spend up, ROAS up",
  efficient: "Spend down, ROAS up",
  falling: "Spend down, ROAS down",
  steady: "One or both flat",
};
export type Movement = keyof typeof MOVEMENTS;

/** Campaign reports group by platform and campaign ID. Match the same grain, never a display name. */
export function campaignKey(row: CampaignRow) {
  return JSON.stringify([row.channel, row.campaignId]);
}

export function campaignMovement(current: CampaignRow[], prior: CampaignRow[]) {
  const before = new Map(prior.map((row) => [campaignKey(row), row]));
  const matches = current.flatMap((row) => {
    const id = campaignKey(row);
    const previous = before.get(id);
    if (!previous) return [];
    const movement = adMovement(
      { spend: row.spend, roas: campaignRatios(row).roas },
      { spend: previous.spend, roas: campaignRatios(previous).roas },
    );
    if (!movement) return [];
    const { spendChange, roasChange } = movement;
    const group: Movement =
      spendChange === 0n || roasChange === 0
        ? "steady"
        : spendChange > 0n
          ? roasChange < 0
            ? "investigate"
            : "expanding"
          : roasChange < 0
            ? "falling"
            : "efficient";
    return [{ row, id, group, ...movement }];
  });
  return matches.sort((a, b) => (a.now === b.now ? a.id.localeCompare(b.id) : a.now > b.now ? -1 : 1));
}

/** Start with rising spend and falling ROAS, otherwise open the largest matched campaign's group. */
export function selectedMovement(requested: Movement | "auto", matches: ReturnType<typeof campaignMovement>): Movement {
  if (requested !== "auto") return requested;
  return matches.some((m) => m.group === "investigate") ? "investigate" : (matches[0]?.group ?? "investigate");
}
