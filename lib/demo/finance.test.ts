import { beforeEach, describe, expect, it } from "vitest";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { demoFinance } from "@/lib/api/finance.demo";
import { demoPeople } from "@/lib/api/people.demo";
import { addDays } from "@/lib/platform/dates";
import { round2 } from "./rating";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
  db().session = { userId: "u-admin", pendingMfaUserId: null };
});

const ledgerUsage = (walletId: string, from: string, to: string) =>
  round2(-db().ledger.filter((l) => l.walletId === walletId && l.type === "usage_charge" && l.reference.slice(3) >= from && l.reference.slice(3) <= to).reduce((a, l) => a + l.amount, 0));

describe("financial figures agree across pages", () => {
  it("statements = ledger usage charges for the month, to the cent", async () => {
    const docs = await demoFinance.listInvoices({ kind: "statement" });
    expect(docs.length).toBeGreaterThan(6);
    for (const d of docs.slice(0, 8)) {
      const detail = await demoFinance.getInvoice(d.id);
      const from = `${d.period}-01`;
      const to = addDays(`${new Date(Date.UTC(Number(d.period!.slice(0, 4)), Number(d.period!.slice(5, 7)), 1)).toISOString().slice(0, 10)}`, -1);
      expect(detail.totals.usage, d.number).toBeCloseTo(ledgerUsage(`w-${d.resellerId}`, from, to), 2);
      expect(Number(d.amount)).toBeCloseTo(detail.totals.usage, 2);
      const t = detail.totals;
      expect(round2(t.opening + t.topups - t.usage + t.other), d.number).toBeCloseTo(t.closing, 2);
      expect(t.other, d.number).toBeCloseTo(0, 2);
    }
  });

  it("profit report revenue per reseller = wallet usage charges + usage recorded as outstanding (paid since or not)", async () => {
    const s = db();
    const r = await demoFinance.getProfitReport({ from: addDays(s.seededOn, -120), to: s.seededOn, granularity: "month" });
    for (const row of r.byReseller.filter((x) => x.key !== "direct")) {
      const w = s.wallets.find((x) => x.resellerId === row.key)!;
      const outstanding = -s.ledger.filter((l) => l.walletId === w.id && l.type === "usage_outstanding").reduce((a, l) => a + l.amount, 0);
      expect(row.revenue, row.label).toBeCloseTo(ledgerUsage(w.id, "0000", "9999") + outstanding, 1);
    }
    const wf = r.waterfall;
    expect(round2(wf.cost + wf.markup - wf.discount)).toBeCloseTo(wf.revenue, 2);
    expect(round2(wf.revenue - wf.cost)).toBeCloseTo(wf.profit, 2);
    expect(r.totals.revenue).toBeCloseTo(r.series.reduce((a, x) => a + x.revenue, 0), 1);
  });

  it("simulator and price list use the same formula, for a reseller and for retail", async () => {
    const b = await demoCatalogue.getCurrentPriceList({ resellerId: "r1" });
    expect(b.priceFor).toEqual({ kind: "reseller", resellerId: "r1", name: expect.any(String) });
    const row = b.rows.find((x) => x.iso2 === "IT" && x.costPerMb !== null)!;
    const sim = await demoFinance.simulate({ resellerId: "r1", networkId: row.id, bytes: 1024 ** 3 });
    const line = sim.lines[0]!;
    expect(row.markupPercent).toBe(line.markupPercent);
    expect(row.discountPercent).toBe(line.discountPercent);
    expect(line.price).toBeCloseTo(row.pricePerMb! * 1024, 9);
    expect(line.price).toBeCloseTo(row.costPerMb! * 1024 * 1.25 * 0.95, 9);
    expect(line.profit).toBeCloseTo(row.profitPerGb!, 9);
    expect(line.marginPercent).toBeCloseTo(row.marginPercent!, 9);

    const retail = await demoCatalogue.getCurrentPriceList({ resellerId: null });
    expect(retail.priceFor).toEqual({ kind: "retail" });
    const rr = retail.rows.find((x) => x.id === row.id)!;
    const direct = (await demoFinance.simulate({ resellerId: "direct", networkId: row.id, bytes: 1024 ** 3 })).lines[0]!;
    expect(rr.discountPercent).toBe(0);
    expect(direct.price).toBeCloseTo(rr.pricePerMb! * 1024, 9);
    expect(direct.profit).toBeCloseTo(rr.profitPerGb!, 9);
  });

  it("price list summary and change markers follow the latest price version", async () => {
    // SP05 rows: the reference price list the versions describe (SP06's follow them, demo)
    const l = await demoCatalogue.getCurrentPriceList({ resellerId: "r1", sponsor: "SP05" });
    const v = db().priceVersions.at(-1)!;
    expect(l.latestUpdate).toMatchObject({ version: v.version, rises: v.changes.filter((c) => c.newCost > c.oldCost).length, falls: v.changes.filter((c) => c.newCost < c.oldCost).length });
    const marked = l.rows.filter((r) => r.change);
    expect(marked.map((r) => r.id).sort()).toEqual(v.changes.map((c) => c.networkId).sort());
    for (const r of marked) {
      const ch = v.changes.find((c) => c.networkId === r.id)!;
      expect(r.change!.oldCostPerMb).toBe(ch.oldCost);
      expect(r.change!.oldPricePerMb / r.pricePerMb!).toBeCloseTo(ch.oldCost / ch.newCost, 9);
    }
    expect(l.summary.avgMarkupPercent).toBe(25);
    expect(l.summary.avgMarginPercent).toBeCloseTo((1 - 1 / (1.25 * 0.95)) * 100, 6);
    expect(l.summary.countriesPriced).toBe(new Set(l.rows.filter((r) => r.pricePerMb !== null && r.iso2 !== "--").map((r) => r.iso2)).size);
  });

  it("resellers see only their own prices in the price list", async () => {
    db().session = { userId: "u-r1", pendingMfaUserId: null };
    const l = await demoCatalogue.getCurrentPriceList({ resellerId: "r3" });
    expect(l.priceFor).toBeNull();
    expect(l.summary.avgCostPerGb).toBeNull();
    const row = l.rows.find((x) => x.pricePerMb !== null)!;
    expect(row.costPerMb).toBeUndefined();
    expect(row.markupPercent).toBeUndefined();
    expect(row.profitPerGb).toBeUndefined();
    expect(row.change?.oldCostPerMb).toBeUndefined();
  });

  it("resellers see their charge without Yesim cost or markup", async () => {
    db().session = { userId: "u-r1", pendingMfaUserId: null };
    const p = db().packages.find((x) => db().usage[x.id] && db().esims.find((e) => e.id === x.esimId)?.resellerId === "r1")!;
    const c = await demoFinance.getChargeBreakdown({ packageId: p.id });
    expect(c.viewer).toBe("reseller");
    expect(c.lines.every((l) => l.costPerMb === null && l.markupPercent === null && l.profit === null)).toBe(true);
    expect(c.total).toBeCloseTo(p.chargedFinal + p.chargedEstimated, 2);
  });

  it("a markup change shows in the price at once and never reprices past charges", async () => {
    const before = await demoCatalogue.getCurrentPriceList({ resellerId: "r1" });
    const ledgerBefore = ledgerUsage("w-r1", "0000", "9999");
    const docs = await demoFinance.listInvoices({ kind: "statement", resellerId: "r1" });
    const stBefore = (await demoFinance.getInvoice(docs[0]!.id)).totals.usage;
    await demoPeople.setResellerMarkup("r1", { markupPercent: 22, reason: "Demo" });
    const after = await demoCatalogue.getCurrentPriceList({ resellerId: "r1" });
    const row = (b: typeof before) => b.rows.find((x) => x.iso2 === "IT" && x.costPerMb !== null)!.pricePerMb!;
    expect(row(after) / row(before)).toBeCloseTo(1.22 / 1.25, 9);
    expect(ledgerUsage("w-r1", "0000", "9999")).toBeCloseTo(ledgerBefore, 2);
    expect((await demoFinance.getInvoice(docs[0]!.id)).totals.usage).toBeCloseTo(stBefore, 2);
    expect((await demoFinance.listMarkupHistory("r1")).some((m) => m.previousPercent === 25 && m.markupPercent === 22 && m.effectiveAt >= db().seededAt)).toBe(true);
  });
});
