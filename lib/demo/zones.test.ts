import { beforeEach, describe, expect, it } from "vitest";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { demoEsims } from "@/lib/api/esims.demo";
import { CATALOGUE, ZONE_BY_ID } from "./catalogue";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const as = (userId: string) => (db().session = { userId, pendingMfaUserId: null });
const ITALY = "lz79313";

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
  as("u-admin");
});

describe("demo templates (seed v21)", () => {
  it("Italy: supplier ID 1262510, 30 GB, 31 days, monthly x 7, priority 1, destination list Italy, hold €99.23", async () => {
    const it = (await demoCatalogue.listPlans({ q: "Italy" })).find((p) => p.name === "Italy")!;
    expect(it).toMatchObject({ ocsId: "1262510", dataBytes: 30 * 1073741824, validityDays: 31, priority: 1, destinationList: "Italy", status: "available", recurring: { period: "monthly", every: 1, renewals: 7, carryOver: false } });
    // 30 GB × TIM Italy's €0.002584/MB × 1.25 (default markup)
    expect(it.defaultHold).toBe("99.23");
  });

  it("one Draft and one Retired; neither is offered to resellers, the Retired one keeps its packages", async () => {
    const all = await demoCatalogue.listPlans({});
    expect(all.filter((p) => p.status === "draft").map((p) => p.name)).toEqual(["Italy 50GB"]);
    expect(all.filter((p) => p.status === "retired").map((p) => p.name)).toEqual(["Orange 50GB"]);
    expect(all.find((p) => p.name === "Italy 50GB")!.packagesEver).toBe(0);
    expect(all.find((p) => p.name === "Orange 50GB")!.packagesEver).toBeGreaterThan(0);
    as("u-r3");
    const sellable = (await demoCatalogue.listPlansCatalogue()).map((i) => i.basePlanName);
    expect(sellable).not.toContain("Orange 50GB");
    expect(sellable).not.toContain("Italy 50GB");
  });

  it("search finds templates by any network of their zone and says why", async () => {
    const byTadig = await demoCatalogue.listPlans({ q: "ITAOM" });
    expect(byTadig.find((p) => p.name === "Italy")?.match).toBe("Vodafone Italy (ITAOM, 222-10)");
    const byMcc = await demoCatalogue.listPlans({ q: "222-10" });
    expect(byMcc.find((p) => p.name === "Italy")?.match).toBe("Vodafone Italy (ITAOM, 222-10)");
    expect((await demoCatalogue.listPlans({ q: "Italy" })).find((p) => p.name === "Italy")?.match).toBeNull();
    // ENIGMA_LZ reaches Morocco; the Italy zone doesn't
    const morocco = await demoCatalogue.listPlans({ q: "Morocco" });
    expect(morocco.some((p) => p.zoneName === "ENIGMA_LZ")).toBe(true);
    expect(morocco.some((p) => p.zoneName === "Italy")).toBe(false);
  });
});

describe("lifecycle and renewals on the template", () => {
  it("the Status control follows the lifecycle rules", async () => {
    await expect(demoCatalogue.setPlanStatus("t-italy", "draft")).rejects.toMatchObject({ code: "STATUS_CHANGE_REFUSED" });
    expect((await demoCatalogue.setPlanStatus("t-italy-50", "available")).status).toBe("available");
    expect((await demoCatalogue.setPlanStatus("t-orange-50", "available")).status).toBe("available");
    as("u-support");
    await expect(demoCatalogue.setPlanStatus("t-italy", "retired")).rejects.toMatchObject({ status: 403 });
  });

  it("pausing renewals stops every running series of the template (reason required); running again resumes them", async () => {
    await expect(demoCatalogue.setTemplateRenewals("t-cesare-6m", false, " ")).rejects.toMatchObject({ code: "VALIDATION" });
    const before = (await demoCatalogue.getPlan("t-cesare-6m")).series!;
    expect(before.runningSeries).toBeGreaterThan(0);
    const paused = await demoCatalogue.setTemplateRenewals("t-cesare-6m", false, "Supplier maintenance");
    expect(paused.renewalsPaused?.reason).toBe("Supplier maintenance");
    expect(db().renewals.filter((r) => r.planId === "t-cesare-6m" && r.status === "running")).toHaveLength(0);
    // an eSIM's own resume is refused while the template is paused
    const r = db().renewals.find((x) => x.planId === "t-cesare-6m" && x.pausedByTemplate)!;
    await expect(demoEsims.setRenewals(r.id, "resume")).rejects.toMatchObject({ code: "TEMPLATE_RENEWALS_PAUSED" });
    await demoCatalogue.setTemplateRenewals("t-cesare-6m", true, "Maintenance over");
    expect((await demoCatalogue.getPlan("t-cesare-6m")).series!.runningSeries).toBe(before.runningSeries);
  });

  it("a reseller sees a template they may assign in their own prices, without cost, IDs or other resellers", async () => {
    as("u-r1");
    const t = await demoCatalogue.getPlan("t-italy");
    expect(t.viewer).toBe("reseller");
    expect(t.ocsId).toBeNull();
    expect(t.estimate).toBeNull();
    expect(t.networks.every((n) => n.costPerMb === null)).toBe(true);
    expect(t.resellerPrices.map((r) => r.resellerId)).toEqual(["r1"]);
    expect(t.packages.revenue).toBeNull();
    await expect(demoCatalogue.getPlan("t-orange-50-6m")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(demoCatalogue.getPlan("t-italy-50")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("admins get the full-commitment estimate: revenue − Yesim cost = profit", async () => {
    const t = await demoCatalogue.getPlan("t-italy");
    expect(t.estimate!.packages).toBe(7);
    expect(Number(t.estimate!.revenue) - Number(t.estimate!.cost)).toBeCloseTo(Number(t.estimate!.profit), 1);
  });
});

describe("location zones", () => {
  it("lists the four zones with IDs, profiles and use; TEST_LZ is unused and can be hidden", async () => {
    const rows = await demoCatalogue.listZoneRows({});
    const by = Object.fromEntries(rows.map((z) => [z.name, [z.supplierZoneId, z.sponsor, z.networkProfile, z.countryCount, z.inUse]]));
    expect(by).toEqual({
      Italy: ["79313", "SP05", "SP05_YESEN01", 1, true],
      ENIGMA_LZ: ["51012", "SP05", "SP05_YESEN01", 159, true],
      Orange: ["81640", "SP06", "SP06_YESEN01", 135, true],
      TEST_LZ: ["50382", "SP05", "SP05_YESEN01", 173, false],
    });
    expect((await demoCatalogue.listZoneRows({ includeUnused: false })).map((z) => z.name)).not.toContain("TEST_LZ");
    expect((await demoCatalogue.listZoneRows({ sponsor: "SP06" })).map((z) => z.name)).toEqual(["Orange"]);
  });

  it("the Italy zone page: TIM sets the default hold; prices for retail or a reseller", async () => {
    const z = await demoCatalogue.getZone(ITALY);
    expect(z.holdSetter).toMatchObject({ operator: "TIM Italy", costPerMb: 0.002584 });
    expect(z.networks.map((n) => n.tadigs[0])).toEqual(["ITAFM", "ITAWI", "ITAOM", "ITASI"]);
    expect(z.spreadWarning).toBe(true);
    expect(z.templates.map((t) => t.name).sort()).toEqual(["Italy", "Italy 2 months", "Italy 5 months", "Italy 50GB"].sort());
    const blue = await demoCatalogue.getZone(ITALY, { resellerId: "r2" });
    // Blue Horizon: 15% markup, no reseller-wide discount
    expect(blue.networks.find((n) => n.tadigs[0] === "ITASI")!.pricePerMb).toBeCloseTo(0.002584 * 1.15, 9);
  });

  it("build a new version without TIM, move the Italy templates, and the old zone becomes Unused", async () => {
    const builder = await demoCatalogue.getZoneBuilder("SP05");
    const italy = ZONE_BY_ID.get(ITALY)!.networkIds.filter((id) => builder.networks.find((n) => n.id === id)!.operator !== "TIM Italy");
    await expect(demoCatalogue.buildZone({ name: "Italy", sponsor: "SP05", networkIds: italy, fromZoneId: ITALY })).rejects.toMatchObject({ code: "VALIDATION" });
    const z = await demoCatalogue.buildZone({ name: "Italy no TIM", sponsor: "SP05", networkIds: italy, fromZoneId: ITALY });
    expect(z).toMatchObject({ countryCount: 1, networkCount: 3, inUse: false, builtFrom: { name: "Italy" } });
    expect(CATALOGUE.zones.some((x) => x.id === z.id)).toBe(true);

    const preview = await demoCatalogue.previewMoveTemplates(z.id);
    const it = preview.templates.find((t) => t.name === "Italy")!;
    // the hold falls from TIM's price to Vodafone's: 30 GB × 0.000762 × 1.25
    expect(it.before.hold).toBe("99.23");
    expect(it.after.hold).toBe((Math.round(30 * 1024 * 0.000762 * 1.25 * 100) / 100).toFixed(2));
    await demoCatalogue.moveTemplates(z.id, preview.templates.map((t) => t.id));
    const rows = await demoCatalogue.listZoneRows({});
    expect(rows.find((x) => x.id === ITALY)!.inUse).toBe(false);
    expect(rows.find((x) => x.id === z.id)!.templates).toHaveLength(4);
    // built zones survive a reload of the store
    __setState(JSON.parse(JSON.stringify(db())));
    expect(ZONE_BY_ID.get(z.id)?.name).toBe("Italy no TIM");
  });

  it("templates only move to a zone of their sponsor; building is admin only", async () => {
    await expect(demoCatalogue.moveTemplates("z-orange", ["t-italy"])).rejects.toMatchObject({ code: "SPONSOR_MISMATCH" });
    as("u-support");
    await expect(demoCatalogue.buildZone({ name: "X", sponsor: "SP05", networkIds: ["n202"], fromZoneId: null })).rejects.toMatchObject({ status: 403 });
  });
});
