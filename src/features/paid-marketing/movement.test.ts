import { expect, it } from "vitest";
import { adMovement } from "@/lib/ad-totals";
import { campaignMovement, selectedMovement } from "./movement";
const row = (campaignId: string, spend: string | null, platformRevenue: number | null, channel = "meta_ads") => ({
  campaignId,
  channel,
  spend,
  platformRevenue,
  campaignName: "Same name",
  conversions: null,
  impressions: null,
  clicks: null,
});
it("keeps exact spend differences and excludes credits and undefined returns in either period", () => {
  const current = { spend: "9007199254740992.01", roas: 1 };
  const prior = { spend: "9007199254740992", roas: 2 };
  expect(adMovement(current, prior)).toMatchObject({ spendChange: 10000000n, roasChange: -1 });
  for (const invalid of [
    { spend: "-1", roas: 2 },
    { spend: "0", roas: 2 },
    { spend: "1", roas: null },
    { spend: "1", roas: Infinity },
  ]) {
    expect(adMovement(current, invalid)).toBeNull();
    expect(adMovement(invalid, prior)).toBeNull();
  }
});

it("matches platform and ID with positive observed spend in both periods", () => {
  const now = [
    row("1", "10", 12),
    row("2", "5", 15),
    row("3", "4", 0),
    row("4", "0", 3),
    row("5", "6", null),
    row("6", "2", 3),
  ];
  const before = [
    row("1", "8", 16),
    row("2", "10", 20),
    row("3", "1", 2),
    row("4", "2", 3),
    row("5", "4", 3),
    row("6", "1", 1, "google_ads"),
  ];
  expect(campaignMovement(now, before).map((r) => [r.group, r.spendChange])).toEqual([
    ["investigate", 2000000000n],
    ["efficient", -5000000000n],
    ["investigate", 3000000000n],
  ]);
});
it("classifies small exact changes without rounding money and keeps ties separate", () => {
  const before = ["1", "2", "3", "4"].map((id) => row(id, "10", 20));
  expect(
    campaignMovement(
      [row("1", "12", 36), row("2", "9", 10), row("3", "10", 50), row("4", "10.000000001", 10)],
      before,
    ).map((m) => m.group),
  ).toEqual(["expanding", "investigate", "steady", "falling"]);
});

it("opens a populated group by default and honors a manually selected empty group", () => {
  const current = [row("1", "25", 75), row("2", "5", 5)];
  const prior = [row("1", "20", 40), row("2", "4", 8)];
  const matches = campaignMovement(current, prior);
  expect(selectedMovement("auto", matches)).toBe("investigate");
  expect(selectedMovement("auto", matches.slice(0, 1))).toBe("expanding");
  expect(selectedMovement("falling", matches)).toBe("falling");
});
