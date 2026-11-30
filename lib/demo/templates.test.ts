import { beforeEach, describe, expect, it } from "vitest";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { demoEsims } from "@/lib/api/esims.demo";
import { demoFinance } from "@/lib/api/finance.demo";
import { EMPTY_TEMPLATE, toTemplateInput } from "@/lib/platform/template-form";
import { sponsorCost, zoneNetworks } from "./catalogue";
import { holdFor } from "./pricing";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const as = (userId: string) => (db().session = { userId, pendingMfaUserId: null });

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
  as("u-admin");
});

describe("template wizard: the Review step's hold and prices", () => {
  it("default hold = data × the zone's dearest supplier price × (1 + default markup); override replaces it", async () => {
    const s = db();
    const dataBytes = 10 * 1073741824;
    const max = Math.max(...zoneNetworks("lz79313").map((n) => n.costPerMb!));
    const p = await demoCatalogue.pricingPreview({ zoneId: "lz79313", dataBytes, holdOverride: null });
    expect(Number(p.defaultHold)).toBeCloseTo(10240 * max * (1 + s.settings.defaultMarkupPercent / 100), 2);
    expect(p.sponsor).toBe("SP05");
    expect(p.countryCount).toBe(1);
    const o = await demoCatalogue.pricingPreview({ zoneId: "lz79313", dataBytes, holdOverride: 42 });
    expect(o.defaultHold).toBe("42.00");
    expect(o.resellers.filter((r) => r.status === "active").every((r) => r.hold === "42.00")).toBe(true);
  });

  it("price per GB for retail and each reseller follows cost × (1 + markup) × (1 − reseller-wide discount)", async () => {
    const s = db();
    const p = await demoCatalogue.pricingPreview({ zoneId: "lz79313", dataBytes: 1073741824, holdOverride: null });
    const cost = p.costPerMb!;
    expect(p.retail!.min).toBeCloseTo(cost.min * (1 + s.settings.retailMarkupPercent / 100), 12);
    // Lanka Roam: 25% markup, 5% reseller-wide discount
    const r1 = p.resellers.find((r) => r.resellerId === "r1")!;
    expect(r1.perMb!.max).toBeCloseTo(cost.max * 1.25 * 0.95, 12);
    expect(Number(r1.hold)).toBeCloseTo(1024 * cost.max * 1.25 * 0.95, 2);
  });

  it("an SP06 zone is priced with SP06's (demo, derived) prices", async () => {
    const p = await demoCatalogue.pricingPreview({ zoneId: "z-orange", dataBytes: 1073741824, holdOverride: null });
    expect(p.sponsor).toBe("SP06");
    const sp06 = zoneNetworks("z-orange").map((n) => sponsorCost(n, "SP06")).filter((x): x is number => x !== null);
    expect(p.costPerMb!.max).toBeCloseTo(Math.max(...sp06), 12);
    const sp05 = zoneNetworks("z-orange").map((n) => n.costPerMb).filter((x): x is number => x !== null);
    expect(p.costPerMb!.max).not.toBeCloseTo(Math.max(...sp05), 9);
  });

  it("the template detail's reseller prices and holds match the sale's hold", async () => {
    const t = await demoCatalogue.getPlan("t-italy-5m");
    const r2 = t.resellerPrices.find((r) => r.resellerId === "r2")!;
    expect(Number(r2.hold)).toBeCloseTo(holdFor(db(), db().plans.find((p) => p.id === "t-italy-5m")!, { kind: "reseller", resellerId: "r2" }), 2);
    expect(t.packages.counts.active + t.packages.counts.renewing + t.packages.counts.awaiting_funds).toBe(t.activePackages);
    expect(Number(t.packages.revenue)).toBeGreaterThan(Number(t.packages.profit));
  });
});

describe("creating and editing templates", () => {
  const input = toTemplateInput({ ...EMPTY_TEMPLATE, name: "Italy 3 months", sponsor: "SP05", zoneId: "lz79313", validityDays: "31", dataGb: "5", recurringOn: true, renewals: "3" });

  it("through the API: saved at once", async () => {
    const r = await demoCatalogue.createPlan(input);
    expect(r.kind).toBe("saved");
    expect(db().plans[0]).toMatchObject({ name: "Italy 3 months", dataBytes: 5368709120, recurring: { renewals: 3 } });
  });

  it("in the OCS portal: the values to copy, then Sync from OCS brings it in", async () => {
    db().settings.templateWriteMethod = "ocs_portal";
    const r = await demoCatalogue.createPlan(input);
    expect(r.kind).toBe("ocs_portal");
    if (r.kind !== "ocs_portal") return;
    expect(r.values.find((v) => v.label === "Data")?.value).toContain("5,368,709,120 bytes");
    expect(db().plans.some((p) => p.name === "Italy 3 months")).toBe(false);
    const sync = await demoCatalogue.syncTemplates();
    expect(sync.created).toBe(1);
    expect(db().plans.some((p) => p.name === "Italy 3 months")).toBe(true);
  });

  it("refuses a zone of another sponsor", async () => {
    await expect(demoCatalogue.createPlan({ ...input, zoneId: "z-orange" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("turning recurring off stops future renewals for everyone on the template", async () => {
    const running = () => db().renewals.filter((r) => r.planId === "t-cesare-6m" && r.status === "running").length;
    expect(running()).toBeGreaterThan(0);
    const t = db().plans.find((p) => p.id === "t-cesare-6m")!;
    await demoCatalogue.updatePlan(t.id, { ...toTemplateInput({ ...EMPTY_TEMPLATE, name: t.name, sponsor: t.sponsor, zoneId: t.zoneId, validityDays: "31", dataGb: "20" }), holdOverride: 256 });
    expect(running()).toBe(0);
  });
});

describe("sponsors, stock and recurring packages", () => {
  it("each eSIM, template and stock count belongs to a sponsor; a package must match the eSIM's sponsor", async () => {
    const s = db();
    for (const p of s.packages) expect(s.esims.find((e) => e.id === p.esimId)!.sponsor).toBe(s.plans.find((x) => x.id === p.planId)!.sponsor);
    expect(s.settings.freeStockBySponsor.SP05 + s.settings.freeStockBySponsor.SP06).toBe(s.settings.freeStock);
    as("u-r2");
    const sp05 = s.esims.find((e) => e.resellerId === "r2" && e.sponsor === "SP05" && e.status === "ACTIVE")!;
    await expect(demoEsims.addPlanToEsim(sp05.id, { planId: "t-orange-spiccia", activation: { mode: "first_use" } }, "x1")).rejects.toMatchObject({ code: "SPONSOR_MISMATCH" });
  });

  it("only the allowed resellers may assign a restricted template", async () => {
    as("u-r2");
    await expect(demoEsims.createEsimOrder({ planId: "t-orange-50-6m", activation: { mode: "first_use" } }, "x2")).rejects.toMatchObject({ code: "PLAN_NOT_ALLOWED" });
    expect((await demoCatalogue.listPlansCatalogue()).some((i) => i.planId === "t-orange-50-6m")).toBe(false);
  });

  it("a new eSIM on a recurring template starts a series and takes stock of its sponsor", async () => {
    const before = db().settings.freeStockBySponsor.SP06;
    as("u-r2");
    const r = await demoEsims.createEsimOrder({ planId: "t-orange-spiccia", activation: { mode: "now" } }, "x3");
    expect(r.outcome).toBe("completed");
    expect(db().settings.freeStockBySponsor.SP06).toBe(before - 1);
    const pkg = db().packages.find((p) => p.orderId === r.orderId)!;
    const series = db().renewals.find((x) => x.id === pkg.renewalId)!;
    expect(series).toMatchObject({ total: null, created: 1, status: "running" });
    expect(series.nextOn).not.toBeNull();
  });

  it("eSIM detail shows 'Month n of N' with the next renewal; admins and the owning reseller stop and resume", async () => {
    const s = db();
    const series = s.renewals.find((r) => r.status === "running" && r.total !== null && r.nextOn && r.resellerId === "r2")!;
    const e = await demoEsims.getEsim(series.esimId);
    const newest = e.plans.find((p) => p.renewal?.id === series.id && p.renewal.index === series.created)!;
    expect(newest.renewal).toMatchObject({ total: series.total, status: "running", nextOn: series.nextOn, canControl: true });
    as("u-r2");
    expect((await demoEsims.setRenewals(series.id, "stop")).status).toBe("stopped");
    expect((await demoEsims.setRenewals(series.id, "resume")).status).toBe("running");
    as("u-r1");
    await expect(demoEsims.setRenewals(series.id, "stop")).rejects.toBeTruthy();
  });

  it("the simulator uses the template's sponsor and discount", async () => {
    const sim = await demoFinance.simulate({ resellerId: "r1", iso2: "IT", bytes: 1073741824, planId: "t-italy-5m" });
    // Lanka Roam has 10% on Italy 5 months (the template discount wins over 5% reseller-wide)
    expect(sim.lines.every((l) => l.discountPercent === 10)).toBe(true);
  });
});
