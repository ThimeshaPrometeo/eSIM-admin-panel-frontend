/**
 * Demo wallets (prepaid credit), transactions, top-up requests and credit
 * alerts (spec 8.18–8.21). Approving a top-up adds credit, pays any
 * outstanding amount first, issues a receipt and, once the credit is above the
 * stop threshold, resumes the wallet's stopped eSIMs and paused renewals.
 */
import { ApiError } from "./errors";
import { creditWallet, debitWallet } from "@/lib/demo/billing";
import { creditInfo, esimName, liveEsimsOf, usageDay, walletName, walletOfReseller, walletView } from "@/lib/demo/derive";
import { round2 } from "@/lib/demo/pricing";
import { forEachPackageDay } from "@/lib/demo/rating";
import type { DState } from "@/lib/demo/model";
import { read, write } from "@/lib/demo/run";
import { assertScope, audit, authorize, notify, nowIso, paginate, requireRole, resellerAudience, tenantAudience, type Caller } from "@/lib/demo/session";
import { formatMoney, money } from "@/lib/platform/money";
import type { CreditStatus } from "@/lib/platform/status";
import type { CreditAlertRow, LedgerEntry, LedgerType, Page, TopupRequest, Wallet } from "@/lib/platform/types";

export type TransactionFilters = {
  walletId?: string | null;
  resellerId?: string | null;
  type?: LedgerType | null;
  esimId?: string | null;
  from?: string | null;
  to?: string | null;
  page?: number;
  pageSize?: number;
};

function findWallet(c: Caller, id: string) {
  const w = c.s.wallets.find((x) => x.id === id);
  if (!w) throw new ApiError(404, "NOT_FOUND");
  assertScope(c, w.resellerId);
  if (!c.tenant && w.kind === "house") throw new ApiError(404, "NOT_FOUND");
  return w;
}

/**
 * The ledger keeps a day's usage per wallet; the list shows it per eSIM from
 * the same rated package-days (so the rows add up to the day's total to the
 * cent). Cached per store version.
 */
let usageCache: { s: DState; seq: number; byKey: Map<string, Map<string, number>> } | null = null;
function esimDayCharges(s: DState) {
  if (usageCache && usageCache.s === s && usageCache.seq === s.seq) return usageCache.byKey;
  const walletIdOf = new Map<string | null, string>();
  const byKey = new Map<string, Map<string, number>>();
  forEachPackageDay(s, (p, date, _lines, charge, owner) => {
    if (!walletIdOf.has(owner)) walletIdOf.set(owner, walletOfReseller(s, owner).id);
    const key = `${walletIdOf.get(owner)}|${date}`;
    const m = byKey.get(key) ?? new Map<string, number>();
    m.set(p.esimId, (m.get(p.esimId) ?? 0) + charge);
    byKey.set(key, m);
  });
  usageCache = { s, seq: s.seq, byKey };
  return byKey;
}

/** One stored row as the list shows it: a day's usage total becomes one row per eSIM (shares of the stored amount). */
function expandRow(s: DState, l: DState["ledger"][number]): (DState["ledger"][number] & { esimId: string | null })[] {
  const isUsage = l.type === "usage_charge" || l.type === "usage_outstanding";
  if (!isUsage || l.esimId) return [{ ...l, esimId: l.esimId ?? null }];
  const per = esimDayCharges(s).get(`${l.walletId}|${usageDay(l)}`);
  const total = per ? [...per.values()].reduce((a, b) => a + b, 0) : 0;
  if (!per || total <= 0) return [{ ...l, esimId: null }];
  const entries = [...per.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const amount = -l.amount;
  let left = amount;
  // the credit before this row, walked down eSIM by eSIM (outstanding rows don't move it)
  let balance = l.type === "usage_charge" ? round2(l.balanceAfter + amount) : l.balanceAfter;
  const rows = entries.map(([esimId, v], i) => {
    const part = i === entries.length - 1 ? round2(left) : round2((amount * v) / total);
    left = round2(left - part);
    if (l.type === "usage_charge") balance = round2(balance - part);
    return { ...l, id: `${l.id}-${esimId}`, amount: -part, balanceAfter: balance, esimId };
  });
  // newest first, like the list
  return rows.filter((r) => r.amount !== 0).reverse();
}

function topupView(s: DState, t: DState["topups"][number]): TopupRequest {
  const name = (id: string | null) => (id ? (s.users.find((u) => u.id === id)?.fullName ?? null) : null);
  return {
    id: t.id,
    resellerId: t.resellerId,
    resellerName: s.resellers.find((r) => r.id === t.resellerId)?.companyName ?? "",
    walletId: t.walletId,
    amount: money(t.amount),
    paymentReference: t.paymentReference,
    note: t.note,
    status: t.status,
    requestedBy: name(t.requestedBy) ?? "",
    createdAt: t.createdAt,
    decidedAt: t.decidedAt,
    decidedBy: name(t.decidedBy),
    decisionNote: t.decisionNote,
    receiptNumber: t.receiptNumber,
    effect: t.status === "approved" && t.outstandingPaid !== null ? { outstandingPaid: money(t.outstandingPaid), resumed: !!t.resumed } : null,
  };
}

let receiptSeq = 100;

export const demoWallets = {
  listWallets: () =>
    read((): Wallet[] => {
      const c = authorize("wallets");
      return c.s.wallets.filter((w) => (c.tenant ? true : w.resellerId === c.resellerId)).map((w) => walletView(c.s, w));
    }),
  getWallet: (id: string) =>
    read((): Wallet => {
      const c = authorize("wallets");
      return walletView(c.s, findWallet(c, id));
    }),
  /** The signed-in reseller's (or assistant's reseller's) wallet. */
  getMyWallet: () =>
    read((): Wallet => {
      const c = authorize("wallets");
      if (!c.resellerId) throw new ApiError(404, "NOT_FOUND");
      return walletView(c.s, walletOfReseller(c.s, c.resellerId));
    }),
  /** Reseller management › Credit alerts: every reseller's credit, last top-up, days left, status and pending top-up. */
  listCreditAlerts: (filters: { status?: CreditStatus | null; q?: string | null } = {}) =>
    read((): CreditAlertRow[] => {
      const c = authorize("resellers");
      if (!c.tenant) throw new ApiError(403, "FORBIDDEN");
      const order: Record<CreditStatus, number> = { stopped: 0, critical: 1, low: 2, ok: 3 };
      return c.s.resellers
        .map((r): CreditAlertRow => {
          const w = walletOfReseller(c.s, r.id);
          const info = creditInfo(c.s, w);
          const pending = c.s.topups.filter((t) => t.resellerId === r.id && t.status === "pending").sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
          return {
            resellerId: r.id,
            name: r.companyName,
            resellerStatus: r.status,
            walletId: w.id,
            credit: info.credit,
            outstanding: info.outstanding,
            creditStatus: info.creditStatus,
            daysLeft: info.daysLeft,
            avgDailySpend: info.avgDailySpend,
            lastTopup: info.lastTopup,
            stoppedAt: info.stoppedAt,
            liveEsims: liveEsimsOf(c.s, w).length,
            pendingTopup: pending ? { id: pending.id, amount: money(pending.amount), createdAt: pending.createdAt } : null,
          };
        })
        .filter((row) => !filters.status || row.creditStatus === filters.status)
        .filter((row) => !filters.q || row.name.toLowerCase().includes(filters.q.trim().toLowerCase()))
        .sort((a, b) => order[a.creditStatus] - order[b.creditStatus] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.name.localeCompare(b.name));
    }),
  createWalletAdjustment: (id: string, input: { direction: "credit" | "debit"; amount: number; description: string }) =>
    write(() => {
      const c = authorize("wallets", "manage");
      requireRole(c, "admin");
      if (!input.description.trim()) throw new ApiError(400, "REASON_REQUIRED", "Add a description; it's kept in the audit log.");
      const w = findWallet(c, id);
      const reference = `ADJ-${String(++c.s.seq).padStart(5, "0")}`;
      if (input.direction === "debit") {
        debitWallet(c.s, w, input.amount, { reference, description: input.description.trim() }, c.u.id);
        audit(c, "wallet.adjusted", "wallet", w.id, `Debit ${formatMoney(input.amount)}: ${input.description}`, w.resellerId);
        return { outstandingPaid: 0, resumed: false };
      }
      const effect = creditWallet(c.s, w, input.amount, { type: w.kind === "house" ? "deposit" : "adjustment", reference, description: input.description.trim() }, c.u.id);
      audit(c, "wallet.adjusted", "wallet", w.id, `Credit ${formatMoney(input.amount)}: ${input.description}`, w.resellerId);
      return effect;
    }),

  // ---------------------------------------------------------- transactions
  listTransactions: (f: TransactionFilters = {}) =>
    read((): Page<LedgerEntry> => {
      const c = authorize("transactions");
      const wallets = c.s.wallets.filter((w) => (c.tenant ? !f.resellerId || w.resellerId === f.resellerId : w.resellerId === c.resellerId));
      const ids = new Set(wallets.map((w) => w.id));
      const rows = c.s.ledger
        .filter((l) => ids.has(l.walletId) && (!f.walletId || l.walletId === f.walletId) && (!f.type || l.type === f.type))
        .filter((l) => (!f.from || l.createdAt.slice(0, 10) >= f.from) && (!f.to || l.createdAt.slice(0, 10) <= f.to))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .flatMap((l) => expandRow(c.s, l))
        .filter((l) => !f.esimId || l.esimId === f.esimId)
        .map((l): LedgerEntry => {
          const w = c.s.wallets.find((x) => x.id === l.walletId)!;
          const e = l.esimId ? c.s.esims.find((x) => x.id === l.esimId) : null;
          return {
            id: l.id,
            walletId: l.walletId,
            walletName: walletName(c.s, w),
            resellerId: w.resellerId,
            type: l.type,
            amount: money(l.amount),
            balanceAfter: money(l.balanceAfter),
            reference: l.reference,
            description: e && (l.type === "usage_charge" || l.type === "usage_outstanding") ? `${l.type === "usage_outstanding" ? "Outstanding: data" : "Data"} on ${usageDay(l)}` : l.description,
            esimId: l.esimId,
            esimName: e ? esimName(c.s, e) : null,
            estimated: l.estimated,
            createdAt: l.createdAt,
          };
        });
      return paginate(rows, f.page, f.pageSize ?? 25);
    }),

  // -------------------------------------------------------- top-up requests
  listTopupRequests: (filters: { status?: TopupRequest["status"] | null } = {}) =>
    read((): TopupRequest[] => {
      const c = authorize(["topup_requests", "wallets"]);
      return c.s.topups
        .filter((t) => (c.tenant || t.resellerId === c.resellerId) && (!filters.status || t.status === filters.status))
        .sort((a, b) => (a.status === "pending") === (b.status === "pending") ? b.createdAt.localeCompare(a.createdAt) : a.status === "pending" ? -1 : 1)
        .map((t) => topupView(c.s, t));
    }),
  createTopupRequest: (input: { amount: number; paymentReference: string; note: string }) =>
    write((): TopupRequest => {
      const c = authorize("topup_requests", "manage");
      requireRole(c, "reseller", "assistant");
      if (!(input.amount > 0)) throw new ApiError(400, "INVALID_AMOUNT", "Enter an amount above zero.");
      const reseller = c.s.resellers.find((r) => r.id === c.resellerId)!;
      const t = {
        id: `t${++c.s.seq}`,
        resellerId: c.resellerId!,
        walletId: walletOfReseller(c.s, c.resellerId).id,
        amount: Math.round(input.amount * 100) / 100,
        paymentReference: input.paymentReference.trim(),
        note: input.note.trim(),
        status: "pending" as const,
        requestedBy: c.u.id,
        createdAt: nowIso(),
        decidedAt: null,
        decidedBy: null,
        decisionNote: null,
        receiptNumber: null,
        outstandingPaid: null,
        resumed: null,
      };
      c.s.topups.unshift(t);
      notify(c.s, tenantAudience(c.s), `Top-up request from ${reseller.companyName}`, `${formatMoney(t.amount)} is waiting for approval.`, "/esim/topup-requests");
      return topupView(c.s, t);
    }),
  approveTopupRequest: (id: string) =>
    write((): TopupRequest => {
      const c = authorize("topup_requests", "manage");
      requireRole(c, "admin", "staff");
      const t = c.s.topups.find((x) => x.id === id);
      if (!t) throw new ApiError(404, "NOT_FOUND");
      if (t.status !== "pending") throw new ApiError(409, "NOT_PENDING");
      const w = c.s.wallets.find((x) => x.id === t.walletId)!;
      const receipt = `RC-${new Date().getUTCFullYear()}-${String(++receiptSeq).padStart(4, "0")}`;
      const effect = creditWallet(c.s, w, t.amount, { type: "topup", reference: receipt, description: "Wallet top-up (bank transfer)" }, c.u.id);
      Object.assign(t, { status: "approved", decidedAt: nowIso(), decidedBy: c.u.id, receiptNumber: receipt, outstandingPaid: effect.outstandingPaid, resumed: effect.resumed });
      audit(c, "topup.approved", "topup_request", t.id, `Top-up of ${formatMoney(t.amount)} approved`, t.resellerId);
      const extra = [effect.outstandingPaid ? `${formatMoney(effect.outstandingPaid)} paid the outstanding amount.` : "", effect.resumed ? "Your eSIMs are running again and paused renewals proceed." : ""].filter(Boolean).join(" ");
      notify(c.s, resellerAudience(c.s, t.resellerId), "Top-up approved", `${formatMoney(t.amount)} was added to your credit. ${extra}`.trim(), "/esim/wallet");
      return topupView(c.s, t);
    }),
  rejectTopupRequest: (id: string, input: { decisionNote: string }) =>
    write(() => {
      const c = authorize("topup_requests", "manage");
      requireRole(c, "admin", "staff");
      const t = c.s.topups.find((x) => x.id === id);
      if (!t) throw new ApiError(404, "NOT_FOUND");
      if (t.status !== "pending") throw new ApiError(409, "NOT_PENDING");
      Object.assign(t, { status: "rejected", decidedAt: nowIso(), decidedBy: c.u.id, decisionNote: input.decisionNote.trim() });
      audit(c, "topup.rejected", "topup_request", t.id, `Top-up of ${formatMoney(t.amount)} rejected: ${input.decisionNote}`, t.resellerId);
      notify(c.s, resellerAudience(c.s, t.resellerId), "Top-up request rejected", input.decisionNote, "/esim/wallet");
    }),
  cancelTopupRequest: (id: string) =>
    write(() => {
      const c = authorize("topup_requests", "manage");
      requireRole(c, "reseller", "assistant");
      const t = c.s.topups.find((x) => x.id === id && x.resellerId === c.resellerId);
      if (!t) throw new ApiError(404, "NOT_FOUND");
      if (t.status !== "pending") throw new ApiError(409, "NOT_PENDING");
      Object.assign(t, { status: "cancelled", decidedAt: nowIso(), decidedBy: c.u.id });
    }),
};

export type WalletsApi = typeof demoWallets;
