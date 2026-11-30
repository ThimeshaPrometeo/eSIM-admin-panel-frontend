import { beforeEach, describe, expect, it } from "vitest";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { demoEsims } from "@/lib/api/esims.demo";
import { CATALOGUE, ZONE_BY_ID } from "./catalogue";
import { isPriced } from "@/lib/platform/coverage";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const as = (userId: string) => (db().session = { userId, pendingMfaUserId: null });

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
  as("u-admin");
});

describe("coverage follows plan → zone → networks", () => {
  it("demo zones are the real SP05 ones plus SP06's Orange, a ~135-country demo subset of ENIGMA_LZ", () => {
    const zones = CATALOGUE.zones.map((z) => [z.name, z.sponsor, z.demoZone]);
    expect(zones).toEqual([["TEST_LZ", "SP05", false], ["ENIGMA_LZ", "SP05", false], ["Italy", "SP05", false], ["Orange", "SP06", true]]);
    const enigma = new Set(ZONE_BY_ID.get("lz51012")!.networkIds);
    expect(ZONE_BY_ID.get("z-orange")!.networkIds.every((id) => enigma.has(id))).toBe(true);
    const orange = new Set(ZONE_BY_ID.get("z-orange")!.networkIds.map((id) => CATALOGUE.networks.find((n) => n.id === id)!.iso2));
    expect(orange.size).toBe(135);
  });

  it("templates mirror the real ones: zone, sponsor, validity and monthly renewals", async () => {
    const plans = await demoCatalogue.listPlans({});
    const by = Object.fromEntries(plans.map((p) => [p.name, [p.zoneName, p.sponsor, p.validityDays, p.recurring?.renewals ?? (p.recurring ? "until stopped" : "no")]]));
    expect(by).toEqual({
      Italy: ["Italy", "SP05", 31, 7],
      "Italy 5 months": ["Italy", "SP05", 31, 5],
      "Italy 50GB": ["Italy", "SP05", 31, "until stopped"],
      "Italy 2 months": ["Italy", "SP05", 65, "no"],
      "Orange 50GB": ["Orange", "SP06", 31, "until stopped"],
      "Orange Spiccia": ["Orange", "SP06", 31, "until stopped"],
      "Orange 50GB 6 Months": ["Orange", "SP06", 31, 6],
      ENIGMA_PLAN: ["ENIGMA_LZ", "SP05", 31, "until stopped"],
      "6 months Cesare": ["ENIGMA_LZ", "SP05", 31, 6],
      "Schede Spicce 6 mesi": ["ENIGMA_LZ", "SP05", 31, 6],
    });
    expect(plans.every((p) => p.hotspot && !p.throttling)).toBe(true);
    expect((await demoCatalogue.listPlans({ zoneId: "lz51012" })).length).toBe(3);
    expect((await demoCatalogue.listPlans({ sponsor: "SP06" })).map((p) => p.name).sort()).toEqual(["Orange 50GB", "Orange 50GB 6 Months", "Orange Spiccia"]);
  });

  it("zones with unpriced networks can be used: ENIGMA_LZ has some, its plans sell", async () => {
    const zone = (await demoCatalogue.listZones()).find((z) => z.id === "lz51012")!;
    expect(zone.unpricedNetworks).toBeGreaterThan(0);
    expect("usable" in zone).toBe(false);
    const p = await demoCatalogue.createPlan({ name: "Test on TEST_LZ", sponsor: "SP05", zoneId: "lz50382", dataBytes: 2 ** 30, validityDays: 7, holdOverride: 15, status: "available", priority: 1, costEur: null, hotspot: true, throttling: null, recurring: null, allowedResellerIds: null });
    expect(p.kind === "saved" && p.plan.status).toBe("available");
  });

  it("countries are those the active plans reach; admins also see priced countries in no plan", async () => {
    const admin = await demoCatalogue.listCoverageCountries({ scope: "all" });
    const inPlan = admin.filter((c) => c.inPlan);
    const out = admin.filter((c) => !c.inPlan);
    expect(inPlan.length).toBe(159); // ENIGMA_LZ ∪ Italy ∪ ORANGE_LZ
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((c) => c.pricedCount > 0 && c.planCount === 0)).toBe(true);
    // without scope "all", only countries in a plan
    expect((await demoCatalogue.listCoverageCountries({})).every((c) => c.inPlan)).toBe(true);
    const it = inPlan.find((c) => c.iso2 === "IT")!;
    expect(it.planCount).toBe(8); // Available only: 3 Italy (Italy 50GB is a Draft) + 3 ENIGMA_LZ + 2 Orange (Orange 50GB is Retired)

    as("u-r1");
    const reseller = await demoCatalogue.listCoverageCountries({ scope: "all" });
    expect(reseller.length).toBe(159);
    expect(reseller.every((c) => c.inPlan)).toBe(true);
    await expect(demoCatalogue.getCoverageCountry(out[0]!.iso2)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a country panel: networks from zone data with 'no price' kept, plans first, zones for admins only", async () => {
    const enigmaUnpriced = ZONE_BY_ID.get("lz51012")!.networkIds.map((id) => CATALOGUE.networks.find((n) => n.id === id)!).find((n) => !isPriced(n) && n.iso2 !== "--")!;
    const d = await demoCatalogue.getCoverageCountry(enigmaUnpriced.iso2);
    expect(d.networks.find((n) => n.id === enigmaUnpriced.id)?.pricePerMb).toBeNull();
    const it = await demoCatalogue.getCoverageCountry("IT");
    expect(it.zones.find((z) => z.name === "ENIGMA_LZ")).toMatchObject({ countryCount: 159, planCount: 3 });
    expect(it.plans.map((p) => p.name)).toContain("Italy 5 months");
    for (const role of ["reseller", "assistant"] as const) {
      const u = db().users.find((x) => x.role === role && x.status === "active" && x.resellerId === "r1")!;
      as(u.id);
      expect((await demoCatalogue.getCoverageCountry("IT")).zones, role).toEqual([]);
    }
  });

  it("selling a plan whose zone has an unpriced network is allowed", async () => {
    const sahan = db().users.find((u) => u.resellerId === "r2" && u.role === "reseller") ?? db().users.find((u) => u.role === "reseller")!;
    as(sahan.id);
    const r = await demoEsims.createEsimOrder({ planId: "t-enigma", activation: { mode: "first_use" } }, "k-enigma");
    expect(r).toMatchObject({ outcome: "completed", planName: "ENIGMA_PLAN" });
  });
});
