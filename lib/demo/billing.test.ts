/**
 * The credit rules (decided 2026-12-02: no reserves): usage is taken from the
 * prepaid credit; at the stop threshold every eSIM of the wallet stops, new
 * sales are blocked and later usage is outstanding; a top-up pays the
 * outstanding amount first and resumes everything; credit alerts at Low /
 * Critical / Stopped. The same rule for the house wallet (direct sales).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { demoEsims } from "@/lib/api/esims.demo";
import { demoFinance } from "@/lib/api/finance.demo";
import { demoWallets } from "@/lib/api/wallets.demo";
import { ApiError } from "@/lib/api/errors";
import { chargeUsage, creditWallet } from "./billing";
import { creditStatus, esimView, isStopped, lastTopup, liveEsimsOf, planState, renewalView } from "./derive";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const as = (userId: string) => {
  db().session = { userId, pendingMfaUserId: null };
};
const wallet = (id: string) => db().wallets.find((w) => w.id === id)!;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ApiError ? e.code : String(e);
  }
};
/** A running package of the reseller (owner) and its eSIM. */
const livePackage = (resellerId: string | null) => db().packages.find((p) => p.state === "active" && !p.adminBlocked && db().esims.find((e) => e.id === p.esimId)?.resellerId === resellerId)!;

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
});

describe("the demo data's credit picture", () => {
  it("one reseller Low, one Critical, one Stopped; the rest OK; nothing reserved anywhere", () => {
    const s = db();
    expect(creditStatus(s, wallet("w-r3"))).toBe("low");
    expect(creditStatus(s, wallet("w-r1"))).toBe("critical");
    expect(creditStatus(s, wallet("w-r5"))).toBe("stopped");
    for (const id of ["w-house", "w-r2", "w-r4", "w-r6"]) expect(creditStatus(s, wallet(id)), id).toBe("ok");
    expect("holds" in s).toBe(false);
    expect(s.ledger.some((l) => (l.type as string) === "hold" || (l.type as string) === "hold_release")).toBe(false);
    // the stopped reseller: no credit, usage after the stop outstanding, a pending top-up, a stop on record
    expect(wallet("w-r5").balance).toBe(0);
    expect(wallet("w-r5").outstanding).toBeCloseTo(14.4, 2);
    expect(s.topups.some((t) => t.resellerId === "r5" && t.status === "pending")).toBe(true);
    expect(s.creditEvents.some((e) => e.walletId === "w-r5" && e.kind === "stopped" && e.esimIds.length > 0)).toBe(true);
    expect(s.audit.some((a) => a.action === "wallet.credit_stopped" && a.resellerId === "r5")).toBe(true);
  });

  it("every wallet's credit is its ledger: credits minus usage taken from it (outstanding usage moves nothing)", () => {
    const s = db();
    for (const w of s.wallets) {
      const sum = s.ledger.filter((l) => l.walletId === w.id && l.type !== "usage_outstanding").reduce((a, l) => a + l.amount, 0);
      expect(sum, w.id).toBeCloseTo(w.balance, 1);
      expect(w.balance, w.id).toBeGreaterThanOrEqual(0);
    }
  });

  it("the stopped reseller's running packages show Stopped: no credit and its series is paused", () => {
    const s = db();
    const p = s.packages.find((x) => x.state === "active" && s.esims.find((e) => e.id === x.esimId)?.resellerId === "r5")!;
    expect(planState(s, p)).toBe("stopped_no_credit");
    expect(renewalView(s, p)?.status).toBe("paused");
    expect(esimView(s, s.esims.find((e) => e.id === p.esimId)!).plans[0]!.state).toBe("stopped_no_credit");
  });
});

describe("credit deduction", () => {
  it("a usage charge is taken from the credit, per eSIM per day", () => {
    const s = db();
    const w = wallet("w-r2");
    const p = livePackage("r2");
    const before = w.balance;
    const r = chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: 12.34, estimated: true });
    expect(r).toEqual({ charged: 12.34, outstanding: 0 });
    expect(w.balance).toBeCloseTo(before - 12.34, 2);
    const row = s.ledger.at(-1)!;
    expect(row).toMatchObject({ type: "usage_charge", amount: -12.34, esimId: p.esimId, estimated: true, reference: `UC-${s.seededOn}` });
  });

  it("the transactions list shows usage per eSIM per day, adding up to the day's total", async () => {
    // a small wallet, so a whole day fits on one page: each day's usage rows add up to the stored day total,
    // including the day the credit ran out (part charged, part outstanding)
    as("u-admin");
    const rows = (await demoWallets.listTransactions({ walletId: "w-r5", pageSize: 100 })).data.filter((r) => r.type === "usage_charge" || r.type === "usage_outstanding");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.esimId && r.esimName)).toBe(true);
    for (const type of ["usage_charge", "usage_outstanding"] as const) {
      const day = rows.find((r) => r.type === "usage_outstanding")!.reference;
      const stored = db().ledger.find((l) => l.walletId === "w-r5" && l.type === type && l.reference === day)!;
      const sum = rows.filter((r) => r.reference === day && r.type === type).reduce((a, r) => a + Number(r.amount), 0);
      expect(sum, type).toBeCloseTo(stored.amount, 2);
    }
  });
});

describe("stop and resume", () => {
  it("credit reaching the threshold stops all the reseller's eSIMs, blocks sales and pauses renewals; a top-up resumes them", async () => {
    const s = db();
    const w = wallet("w-r2");
    const p = livePackage("r2");
    const running = liveEsimsOf(s, w).length;
    expect(running).toBeGreaterThan(1);
    // usage bigger than the credit: credit to zero, the rest outstanding, the wallet stops
    const r = chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: w.balance + 20, estimated: true });
    expect(r.outstanding).toBeCloseTo(20, 2);
    expect(w.balance).toBe(0);
    expect(isStopped(s, w)).toBe(true);
    expect(planState(s, p)).toBe("stopped_no_credit");
    const series = s.renewals.find((x) => x.resellerId === "r2" && x.status === "running")!;
    const newest = s.packages.filter((x) => x.renewalId === series.id).sort((a, b) => (b.renewalIndex ?? 0) - (a.renewalIndex ?? 0))[0]!;
    expect(renewalView(s, newest)?.status).toBe("paused");
    const stop = s.creditEvents.at(-1)!;
    expect(stop).toMatchObject({ walletId: w.id, kind: "stopped" });
    expect(stop.esimIds.length).toBe(running);
    expect(s.audit[0]).toMatchObject({ action: "wallet.credit_stopped", resellerId: "r2" });
    // the eSIM's activity shows the stop
    as("u-r2");
    expect((await demoEsims.getEsimActivity(p.esimId)).some((a) => a.title === "Stopped: no credit")).toBe(true);

    // new sales and new packages are blocked
    expect(await code(demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k-stop"))).toBe("NO_CREDIT");
    expect(await code(demoEsims.addPlanToEsim(p.esimId, { planId: "t-enigma", activation: { mode: "first_use" } }, "k-stop-2"))).toBe("NO_CREDIT");
    expect((await demoEsims.getSellWallet()).stopped).toBe(true);

    // a top-up pays the outstanding amount first, then everything resumes
    const req = await demoWallets.createTopupRequest({ amount: 300, paymentReference: "BT9", note: "" });
    as("u-admin");
    const done = await demoWallets.approveTopupRequest(req.id);
    expect(Number(done.effect?.outstandingPaid)).toBeCloseTo(20, 2);
    expect(done.effect?.resumed).toBe(true);
    expect(w.outstanding).toBe(0);
    expect(w.balance).toBeCloseTo(280, 2);
    expect(isStopped(s, w)).toBe(false);
    expect(planState(s, p)).toBe("active");
    expect(renewalView(s, newest)?.status).toBe("running");
    expect(s.creditEvents.at(-1)).toMatchObject({ walletId: w.id, kind: "resumed" });
    expect(s.audit.some((a) => a.action === "wallet.credit_resumed" && a.resellerId === "r2")).toBe(true);
    as("u-r2");
    expect((await demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k-after")).outcome).toBe("completed");
  });

  it("the demo's stopped reseller resumes when its pending top-up is approved", async () => {
    as("u-admin");
    const s = db();
    const p = s.packages.find((x) => x.state === "active" && s.esims.find((e) => e.id === x.esimId)?.resellerId === "r5")!;
    const done = await demoWallets.approveTopupRequest("t-pending-r5");
    expect(done.effect?.resumed).toBe(true);
    expect(Number(done.effect?.outstandingPaid)).toBeCloseTo(14.4, 2);
    expect(wallet("w-r5").balance).toBeCloseTo(400 - 14.4, 2);
    expect(planState(s, p)).toBe("active");
    expect(creditStatus(s, wallet("w-r5"))).toBe("ok");
  });

  it("a top-up too small to cover the outstanding amount leaves the wallet stopped", () => {
    const s = db();
    const w = wallet("w-r5");
    const r = creditWallet(s, w, 10, { type: "adjustment", reference: "ADJ-T", description: "test" });
    expect(r).toEqual({ outstandingPaid: 10, resumed: false });
    expect(w.outstanding).toBeCloseTo(4.4, 2);
    expect(isStopped(s, w)).toBe(true);
  });
});

describe("outstanding after the stop", () => {
  it("usage reported after the stop is recorded as outstanding and moves no credit", () => {
    const s = db();
    const w = wallet("w-r5");
    const p = s.packages.find((x) => x.state === "active" && s.esims.find((e) => e.id === x.esimId)?.resellerId === "r5")!;
    const before = { balance: w.balance, outstanding: w.outstanding };
    const r = chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: 3.5, estimated: true });
    expect(r).toEqual({ charged: 0, outstanding: 3.5 });
    expect(w.balance).toBe(before.balance);
    expect(w.outstanding).toBeCloseTo(before.outstanding + 3.5, 2);
    expect(s.ledger.at(-1)).toMatchObject({ type: "usage_outstanding", amount: -3.5, balanceAfter: 0, esimId: p.esimId });
  });

  it("a statement adds outstanding usage back: opening + top-ups − usage + outstanding + other = closing", async () => {
    as("u-admin");
    const list = await demoFinance.listInvoices({ kind: "statement", resellerId: "r5" });
    for (const st of list) {
      const d = await demoFinance.getInvoice(st.id);
      const t = d.totals;
      expect(t.opening + t.topups - t.usage + t.outstanding + t.other).toBeCloseTo(t.closing, 2);
    }
  });
});

describe("credit alerts", () => {
  it("Low at 25% and Critical at 10% of the last top-up, Stopped at the threshold; each level alerted once", () => {
    const s = db();
    const w = wallet("w-r2");
    const last = lastTopup(s, w)!.amount;
    const p = livePackage("r2");
    const notes = () => s.notifications.length;
    // down to 20% of the last top-up: Low
    chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: w.balance - 0.2 * last, estimated: false });
    expect(creditStatus(s, w)).toBe("low");
    expect(s.alerts[0]).toMatchObject({ type: "credit_low", walletId: w.id, status: "open" });
    // the reseller hears about it (in-app and email); admins only from Critical on (the default recipients)
    expect(s.notifications.some((n) => n.userId === "u-r2" && n.title === "Credit low: Blue Horizon Tours")).toBe(true);
    expect(s.sentNotifications[0]).toMatchObject({ walletId: w.id, level: "low" });
    expect(s.notifications.some((n) => n.userId === "u-admin" && n.title.startsWith("Credit low: Blue"))).toBe(false);
    const n = notes();
    chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: 0.01 * last, estimated: false });
    expect(notes()).toBe(n); // still Low: no second alert
    // down to 5%: Critical
    chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: w.balance - 0.05 * last, estimated: false });
    expect(creditStatus(s, w)).toBe("critical");
    expect(s.alerts[0]).toMatchObject({ type: "credit_critical", status: "open" });
    // to zero: Stopped
    chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: w.balance, estimated: false });
    expect(creditStatus(s, w)).toBe("stopped");
    expect(s.alerts[0]).toMatchObject({ type: "credit_stopped", status: "open" });
    // a top-up resolves them
    creditWallet(s, w, last, { type: "adjustment", reference: "ADJ-X", description: "test" });
    expect(creditStatus(s, w)).toBe("ok");
    expect(s.alerts.filter((a) => a.walletId === w.id && a.type.startsWith("credit_") && a.status !== "resolved")).toEqual([]);
  });

  it("thresholds are settings; a higher stop threshold stops wallets at once", async () => {
    as("u-admin");
    await demoFinance.updateSettings({ creditLowPercent: 60, creditCriticalPercent: 30 });
    expect(creditStatus(db(), wallet("w-r2"))).toBe("low"); // €1,240 of a €2,287 top-up (54%)
    expect(await code(demoFinance.updateSettings({ creditCriticalPercent: 60 }))).toBe("CREDIT_THRESHOLDS");
    await demoFinance.updateSettings({ creditStopThreshold: 100 });
    expect(isStopped(db(), wallet("w-r1"))).toBe(true); // €49 of credit
    expect(isStopped(db(), wallet("w-r2"))).toBe(false);
  });

  it("the Credit alerts list: every reseller with credit, days left, status and the pending top-up", async () => {
    as("u-admin");
    const rows = await demoWallets.listCreditAlerts();
    expect(rows.map((r) => r.resellerId).sort()).toEqual(db().resellers.map((r) => r.id).sort());
    expect(rows[0]!.creditStatus).toBe("stopped"); // worst first
    const r5 = rows.find((r) => r.resellerId === "r5")!;
    expect(r5.pendingTopup?.id).toBe("t-pending-r5");
    expect(r5.daysLeft).toBe(0);
    expect((await demoWallets.listCreditAlerts({ status: "low" })).map((r) => r.resellerId)).toEqual(["r3"]);
    as("u-r1");
    expect(await code(demoWallets.listCreditAlerts())).toBe("FORBIDDEN");
  });

  it("the admin dashboard needs attention: low credit and stopped resellers", async () => {
    const { demoOverview } = await import("@/lib/api/overview.demo");
    as("u-admin");
    const s = db();
    const o = await demoOverview.getOverview({ from: s.seededOn, to: s.seededOn, granularity: "day" } as Parameters<typeof demoOverview.getOverview>[0]);
    if (o.scope !== "tenant") throw new Error("tenant");
    expect(o.attention.find((a) => a.key === "credit_stopped")?.count).toBe(1);
    expect(o.attention.find((a) => a.key === "credit_low")?.count).toBe(2);
  });
});

describe("direct sales: the house wallet", () => {
  it("when the house wallet runs out, direct-sale eSIMs stop and direct sales are blocked until an admin adds credit", async () => {
    const s = db();
    const w = wallet("w-house");
    const p = livePackage(null);
    chargeUsage(s, w, { esimId: p.esimId, date: s.seededOn, amount: w.balance, estimated: true });
    expect(planState(s, p)).toBe("stopped_no_credit");
    expect(s.alerts[0]).toMatchObject({ type: "credit_stopped", resellerId: null, walletId: "w-house" });
    expect(s.notifications.some((n) => n.userId === "u-admin" && n.title.includes("House wallet"))).toBe(true);
    as("u-admin");
    expect(await code(demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k-house"))).toBe("NO_CREDIT");
    const r = await demoWallets.createWalletAdjustment("w-house", { direction: "credit", amount: 500, description: "Deposit" });
    expect(r.resumed).toBe(true);
    expect(planState(s, p)).toBe("active");
    expect((await demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k-house-2")).outcome).toBe("completed");
  });
});

describe("sales", () => {
  it("a sale reserves nothing: the credit is unchanged and the order records the expected cost", async () => {
    as("u-r2");
    const before = wallet("w-r2").balance;
    const r = await demoEsims.createEsimOrder({ planId: "t-italy-5m", activation: { mode: "now" } }, "k4");
    expect(r.outcome).toBe("completed");
    expect(wallet("w-r2").balance).toBe(before);
    expect(db().orders.find((o) => o.id === r.orderId)!.expectedCost).toBeGreaterThan(0);
    const pkg = db().packages.find((p) => p.orderId === r.orderId)!;
    expect(planState(db(), pkg)).toBe("active");
  });

  it("the same idempotency key returns the original result", async () => {
    as("u-r2");
    const a = await demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "same");
    const b = await demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "same");
    expect(b).toEqual(a);
    expect(db().orders.filter((o) => o.idempotencyKey === "same").length).toBe(1);
  });

  it("being verified and failed outcomes", async () => {
    as("u-r2");
    const v = await demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k6", "needs_check");
    expect(v.outcome).toBe("needs_check");
    const f = await demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k7", "failed");
    expect(f.outcome).toBe("failed");
    expect(db().orders.find((o) => o.id === f.orderId)!.status).toBe("failed");
  });

  it("daily sale limit", async () => {
    as("u-r2");
    db().salesToday = { date: db().salesToday.date, count: db().settings.dailySaleLimit, capUsed: 0 };
    db().salesToday.date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
    expect(await code(demoEsims.createEsimOrder({ planId: "t-italy", activation: { mode: "first_use" } }, "k8"))).toBe("DAILY_LIMIT_REACHED");
  });

  it("a debit can't take the credit below zero", async () => {
    as("u-admin");
    const w = wallet("w-r1");
    expect(await code(demoWallets.createWalletAdjustment(w.id, { direction: "debit", amount: w.balance + 5, description: "test" }))).toBe("INSUFFICIENT_CREDIT");
  });

  it("staff can approve; resellers can't, and can't see other wallets", async () => {
    as("u-r1");
    expect(await code(demoWallets.approveTopupRequest("t-pending-r5"))).toBe("FORBIDDEN");
    expect(await code(demoWallets.getWallet("w-r2"))).toBe("NOT_FOUND");
  });
});
