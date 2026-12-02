import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { demoEsims } from "@/lib/api/esims.demo";
import { zoneNetworks } from "./catalogue";
import { walletOfReseller } from "./derive";
import { buyerPricePerMb, range, retailPricePerMb } from "./pricing";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";
import { BYTES } from "@/lib/platform/units";

const NOW = new Date("2026-11-23T06:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  __setLatency(false);
  __setState(createSeed(NOW));
  db().session = { userId: "u-admin", pendingMfaUserId: null };
});
const as = (userId: string) => (db().session = { userId, pendingMfaUserId: null });

/** data × the median of the given per-MB prices on the zone's networks in `iso2`. */
function expectedCost(planId: string, iso2: string | null, price: (n: ReturnType<typeof zoneNetworks>[number]) => number | null) {
  const p = db().plans.find((x) => x.id === planId)!;
  const r = range(zoneNetworks(p.zoneId).filter((n) => !iso2 || n.iso2 === iso2).map(price).filter((x): x is number => x !== null))!;
  return { cost: (p.dataBytes / BYTES.MB) * r.typical, perGbTypical: r.typical * 1024 };
}

describe("Sell step: expected cost per country", () => {
  it("only templates that work in the country, priced at the reseller's prices there", async () => {
    as("u-r1");
    const items = await demoCatalogue.listPlansCatalogue({ country: "IT" });
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.countries.includes("IT") && i.expected?.iso2 === "IT")).toBe(true);
    for (const i of items.slice(0, 5)) {
      const want = expectedCost(i.planId, "IT", (n) => buyerPricePerMb(db(), { kind: "reseller", resellerId: "r1" }, n, i.planId));
      expect(Number(i.expected!.cost)).toBeCloseTo(want.cost, 2);
      expect(i.expected!.perGb.typical).toBeCloseTo(want.perGbTypical, 6);
      expect(i.expected!.perGb.min).toBeLessThanOrEqual(i.expected!.perGb.typical);
    }
  });

  it("without a country, the typical price across the zone", async () => {
    as("u-r1");
    const items = await demoCatalogue.listPlansCatalogue({});
    const i = items.find((x) => x.countries.length > 10)!;
    const want = expectedCost(i.planId, null, (n) => buyerPricePerMb(db(), { kind: "reseller", resellerId: "r1" }, n, i.planId));
    expect(i.expected!.iso2).toBeNull();
    expect(Number(i.expected!.cost)).toBeCloseTo(want.cost, 2);
  });

  it("admins see supplier cost; staff see the direct-sale price, never cost", async () => {
    const admin = (await demoCatalogue.listPlansCatalogue({ country: "IT" }))[0]!;
    const cost = expectedCost(admin.planId, "IT", (n) => buyerPricePerMb(db(), { kind: "house" }, n, admin.planId));
    expect(Number(admin.expected!.cost)).toBeCloseTo(cost.cost, 2);
    as("u-support");
    const staff = (await demoCatalogue.listPlansCatalogue({ country: "IT" })).find((x) => x.planId === admin.planId)!;
    const plan = db().plans.find((p) => p.id === admin.planId)!;
    const retail = expectedCost(admin.planId, "IT", (n) => retailPricePerMb(db(), n, plan.sponsor));
    expect(Number(staff.expected!.cost)).toBeCloseTo(retail.cost, 2);
    expect(Number(staff.expected!.cost)).toBeGreaterThan(Number(admin.expected!.cost));
    expect(staff.perGb.min).toBeGreaterThan(admin.perGb.min);
  });

  it("the header: the reseller's own credit and days left, or the house wallet for a direct sale", async () => {
    as("u-r1");
    const r = await demoEsims.getSellWallet();
    expect(r).toMatchObject({ direct: false, walletName: "Your wallet", creditStatus: "critical", stopped: false });
    expect(Number(r.credit)).toBeCloseTo(walletOfReseller(db(), "r1").balance, 2);
    expect(r.daysLeft).toBe(0);
    as("u-r5");
    expect(await demoEsims.getSellWallet()).toMatchObject({ stopped: true });
    as("u-admin");
    expect(await demoEsims.getSellWallet()).toMatchObject({ direct: true, walletName: "House wallet" });
  });
});
