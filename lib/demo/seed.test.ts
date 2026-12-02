import { describe, expect, it } from "vitest";
import { isPriced } from "@/lib/platform/coverage";
import type { PlanState } from "@/lib/platform/status";
import { NETWORK_BY_ID, zoneNetworks } from "./catalogue";
import { creditStatus, planState } from "./derive";
import { buyerPricePerMb, discountFor, expectedCostFor, planPerMbRange, pricePerMb } from "./pricing";
import { createSeed } from "./seed";

const now = new Date("2026-11-23T06:00:00Z");
const s = createSeed(now);

describe("demo seed", () => {
  it("is deterministic for a given day", () => {
    expect(JSON.stringify(createSeed(now))).toBe(JSON.stringify(s));
  });

  it("has the planned amounts", () => {
    expect(s.esims.length).toBeGreaterThanOrEqual(115);
    expect(s.esims.filter((e) => e.resellerId === null).length).toBe(16);
    expect(s.resellers.length).toBe(6);
    expect(s.plans.length).toBe(10);
    expect(s.customers.length).toBe(60);
  });

  it("keeps every wallet consistent: credit = ledger (outstanding usage moves nothing), never negative", () => {
    for (const w of s.wallets) {
      const ledger = s.ledger.filter((l) => l.walletId === w.id && l.type !== "usage_outstanding");
      const sum = ledger.reduce((a, l) => a + l.amount, 0);
      expect(Math.abs(sum - w.balance)).toBeLessThan(0.02);
      expect(w.balance).toBeGreaterThanOrEqual(-0.005);
      expect(w.outstanding).toBeGreaterThanOrEqual(0);
      for (const l of ledger) expect(l.balanceAfter).toBeGreaterThanOrEqual(-0.01);
      // outstanding = usage recorded after the stop, less what top-ups recovered
      const owed = -s.ledger.filter((l) => l.walletId === w.id && l.type === "usage_outstanding").reduce((a, l) => a + l.amount, 0);
      const recovered = -s.ledger.filter((l) => l.walletId === w.id && l.type === "outstanding_recovery").reduce((a, l) => a + l.amount, 0);
      expect(w.outstanding, w.id).toBeCloseTo(owed - recovered, 2);
    }
  });

  it("tells the credit stories: r1 Critical, r3 Low, r5 Stopped with usage outstanding", () => {
    const w = (id: string) => s.wallets.find((x) => x.id === id)!;
    expect(creditStatus(s, w("w-r1"))).toBe("critical");
    expect(creditStatus(s, w("w-r3"))).toBe("low");
    expect(creditStatus(s, w("w-r5"))).toBe("stopped");
    expect(w("w-r4").balance).toBeCloseTo(120, 1);
    expect(w("w-r5").balance).toBe(0);
    expect(w("w-r5").outstanding).toBeCloseTo(14.4, 2);
    expect(w("w-r5").stoppedAt).not.toBeNull();
    expect(s.topups.some((t) => t.resellerId === "r5" && t.status === "pending")).toBe(true);
  });

  it("has every plan state", () => {
    const states = new Set<PlanState>(s.packages.map((p) => planState(s, p)));
    for (const st of ["stopped_no_credit", "blocked_by_admin", "pending_first_use", "active", "expired", "ended"] as PlanState[])
      expect(states, st).toContain(st);
  });

  it("has every eSIM status and the unknown install status", () => {
    const st = s.esims.map((e) => `${e.status}:${e.suspendedBy ?? ""}`);
    expect(st.filter((x) => x === "SUSPENDED:reseller").length).toBe(5);
    expect(st.filter((x) => x === "SUSPENDED:admin").length).toBe(3);
    expect(st.filter((x) => x === "SUSPENDED:rule").length).toBe(1);
    expect(st.filter((x) => x.startsWith("END_OF_LIFE")).length).toBe(2);
    expect(s.esims.some((e) => e.installStatus === "unknown" && e.installStatusRaw === "Pending-Download-Retry")).toBe(true);
  });

  it("prices with the backend formula and the most specific discount", () => {
    expect(pricePerMb(0.002, 25, 10)).toBeCloseTo(0.002 * 1.25 * 0.9, 10);
    expect(discountFor(s, "r1", "t-italy-5m")).toBe(10); // plan-specific wins
    expect(discountFor(s, "r1", "t-enigma")).toBe(5); // reseller-wide
    expect(discountFor(s, "r2", null)).toBe(0);
    const tim = [...NETWORK_BY_ID.values()].find((n) => n.operator === "TIM Italy")!;
    expect(buyerPricePerMb(s, { kind: "reseller", resellerId: "r1" }, tim, "t-italy-5m")).toBeCloseTo(tim.costPerMb! * 1.25 * 0.9, 10);
    expect(buyerPricePerMb(s, { kind: "house" }, tim, null)).toBe(tim.costPerMb);
    const unpriced = [...NETWORK_BY_ID.values()].find((n) => !isPriced(n))!;
    expect(buyerPricePerMb(s, { kind: "reseller", resellerId: "r1" }, unpriced, null)).toBeNull();
  });

  it("expected cost: plan data × the buyer's typical (median) zone price, never the dearest", () => {
    const it3 = s.plans.find((p) => p.id === "t-italy-5m")!;
    const r = planPerMbRange(s, it3, { kind: "reseller", resellerId: "r2" })!;
    expect(expectedCostFor(s, it3, { kind: "reseller", resellerId: "r2" })).toBeCloseTo(10240 * r.typical, 1);
    expect(r.typical).toBeLessThan(r.max);
    expect(zoneNetworks(it3.zoneId).length).toBeGreaterThan(1);
  });
});
