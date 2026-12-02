/**
 * Read models built from the demo tables, in the API's shapes (money as
 * decimal strings). Also the rules the backend applies: plan state mapping
 * (CONVENTIONS §7), and the wallet's credit figures (credit status against
 * the last top-up, days left at the last 7 days' usage).
 */
import { addDays, dateInZone } from "@/lib/platform/dates";
import { money } from "@/lib/platform/money";
import type { CreditStatus, PlanState } from "@/lib/platform/status";
import type { CreditInfo, Esim, EsimLastSeen, EsimPlan, Me, Reseller, Wallet, WalletSummary } from "@/lib/platform/types";
import { effectivePermissions } from "@/lib/platform/permissions";
import { esimDisplayName } from "@/lib/platform/esim-rules";
import { NETWORK_BY_ID } from "./catalogue";
import { lastKnownNetwork, packageOwner } from "./rating";
import { classifyCredit, levelAmount, type CreditFigures, type LevelRules } from "@/lib/platform/credit-notifications";
import type { DEsim, DLedger, DPackage, DState, DUser, DWallet } from "./model";

// ------------------------------------------------------------------ credit

/** The day a ledger row's usage belongs to (usage rows carry it in their reference "UC-YYYY-MM-DD"). */
export function usageDay(l: Pick<DLedger, "reference" | "createdAt">) {
  return l.reference.startsWith("UC-") ? l.reference.slice(3, 13) : dateInZone(new Date(l.createdAt));
}

/** The wallet's last credit: a top-up, a deposit or an admin credit. */
export function lastTopup(s: DState, w: DWallet): { amount: number; at: string } | null {
  for (let i = s.ledger.length - 1; i >= 0; i--) {
    const l = s.ledger[i]!;
    if (l.walletId === w.id && l.amount > 0 && (l.type === "topup" || l.type === "deposit" || l.type === "adjustment")) return { amount: l.amount, at: l.createdAt };
  }
  return null;
}

/** Average daily usage charge over the last 7 full days (taken from credit or recorded as outstanding); "today" is the demo's day, like the dashboard. */
export function avgDailySpend(s: DState, w: DWallet, today = s.seededOn) {
  const from = addDays(today, -7);
  let sum = 0;
  for (const l of s.ledger) {
    if (l.walletId !== w.id || (l.type !== "usage_charge" && l.type !== "usage_outstanding")) continue;
    const d = usageDay(l);
    if (d >= from && d < today) sum -= l.amount;
  }
  return Math.max(0, sum / 7);
}

/** Stopped: the credit reached the stop threshold (or an outstanding amount is still owed). */
export function isStopped(s: DState, w: DWallet) {
  return w.stoppedAt !== null || w.outstanding > 0 || w.balance <= s.settings.creditStopThreshold + 1e-9;
}

/** The Low / Critical rules for a wallet: the reseller's override, else the defaults (the house wallet uses the defaults). */
export function walletRules(s: DState, w: DWallet): LevelRules {
  return (w.resellerId ? s.resellerNotify[w.resellerId]?.rules : null) ?? s.creditNotify.rules;
}

/** What the credit rules look at, for this wallet now. */
export function creditFigures(s: DState, w: DWallet): CreditFigures {
  return { credit: w.balance, stopped: isStopped(s, w), lastTopup: lastTopup(s, w)?.amount ?? 0, avgDaily: avgDailySpend(s, w), stopThreshold: s.settings.creditStopThreshold };
}

/** The credit at which the wallet becomes Low / Critical (the highest of each level's conditions). */
export function creditThresholds(s: DState, w: DWallet) {
  const r = walletRules(s, w);
  const f = creditFigures(s, w);
  return { low: levelAmount(r.low, f), critical: levelAmount(r.critical, f), stop: s.settings.creditStopThreshold };
}

/** OK / Low / Critical when ANY condition of the level is reached (% of last top-up, amount, days left); Stopped at the stop threshold. */
export function creditStatus(s: DState, w: DWallet): CreditStatus {
  return classifyCredit(creditFigures(s, w), walletRules(s, w));
}

export function daysLeft(s: DState, w: DWallet) {
  if (isStopped(s, w)) return 0;
  const avg = avgDailySpend(s, w);
  return avg > 0 ? Math.floor((w.balance - s.settings.creditStopThreshold) / avg) : null;
}

export function creditInfo(s: DState, w: DWallet): CreditInfo {
  const t = creditThresholds(s, w);
  const last = lastTopup(s, w);
  return {
    credit: money(w.balance),
    outstanding: money(w.outstanding),
    creditStatus: creditStatus(s, w),
    avgDailySpend: money(avgDailySpend(s, w)),
    daysLeft: daysLeft(s, w),
    lastTopup: last ? { amount: money(last.amount), at: last.at } : null,
    stoppedAt: isStopped(s, w) ? (w.stoppedAt ?? null) : null,
    thresholds: { low: money(t.low), critical: money(t.critical), stop: money(t.stop) },
  };
}

/** Is the wallet that pays for this package stopped? */
export function ownerStopped(s: DState, owner: string | null) {
  return isStopped(s, walletOfReseller(s, owner));
}

export function walletName(s: DState, w: DWallet) {
  return w.kind === "house" ? "House wallet" : (s.resellers.find((r) => r.id === w.resellerId)?.companyName ?? "Wallet");
}

export function walletView(s: DState, w: DWallet): Wallet {
  return {
    id: w.id,
    kind: w.kind,
    resellerId: w.resellerId,
    name: walletName(s, w),
    status: w.resellerId ? (s.resellers.find((x) => x.id === w.resellerId)?.status ?? "active") : "active",
    ...creditInfo(s, w),
  };
}

export function walletSummary(s: DState, w: DWallet): WalletSummary {
  return { walletId: w.id, ...creditInfo(s, w) };
}

export function walletOfReseller(s: DState, resellerId: string | null) {
  return s.wallets.find((w) => (resellerId ? w.resellerId === resellerId : w.kind === "house"))!;
}

/** The approved plan-state mapping (CONVENTIONS §7; backlog BB-2). A running package of a stopped wallet is "Stopped: no credit". */
export function planState(s: DState, p: DPackage): PlanState {
  if (p.state === "deleted") return "ended";
  if (p.state === "expired" || p.state === "depleted") return "expired";
  if (p.adminBlocked) return "blocked_by_admin";
  if (ownerStopped(s, packageOwner(s, p))) return "stopped_no_credit";
  if (p.state === "pending_activation") return "pending_first_use";
  return "active";
}

export function usedBytes(s: DState, p: DPackage) {
  const u = s.usage[p.id];
  return u ? Math.round(u.mb.reduce((a, b) => a + b, 0) * 1048576) : 0;
}

/** A package's recurring series ("Month 2 of 6", next renewal); `canControl` is set by the caller's rights. */
export function renewalView(s: DState, p: DPackage): EsimPlan["renewal"] {
  const r = p.renewalId ? s.renewals.find((x) => x.id === p.renewalId) : undefined;
  if (!r) return null;
  const plan = s.plans.find((x) => x.id === r.planId);
  const newest = p.renewalIndex === r.created;
  return {
    id: r.id,
    index: p.renewalIndex ?? 1,
    total: r.total,
    period: plan?.recurring?.period ?? "monthly",
    // only the newest package of the series carries its status and next date; a stopped wallet pauses it
    status: newest ? (r.status === "running" && ownerStopped(s, r.resellerId) ? "paused" : r.status) : "finished",
    nextOn: newest ? r.nextOn : null,
    canControl: false,
  };
}

export function esimPlanView(s: DState, p: DPackage): EsimPlan {
  return {
    id: p.id,
    orderId: p.orderId,
    planId: p.planId,
    name: p.name,
    priority: s.plans.find((x) => x.id === p.planId)?.priority ?? 1,
    renewal: renewalView(s, p),
    state: planState(s, p),
    activation: p.activation,
    activationDate: p.activationDate,
    startedAt: p.startedAt,
    expiresAt: p.expiresAt,
    usedBytes: usedBytes(s, p),
    limitBytes: p.limitBytes,
    charges: { estimated: money(p.chargedEstimated), final: money(p.chargedFinal) },
    createdAt: p.createdAt,
  };
}

const LIVE: PlanState[] = ["active", "pending_first_use", "stopped_no_credit", "blocked_by_admin"];

export function esimView(s: DState, e: DEsim): Esim {
  const plans = s.packages
    .filter((p) => p.esimId === e.id)
    .map((p) => esimPlanView(s, p))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const current = plans.filter((p) => LIVE.includes(p.state));
  const basis = current.length ? current : plans.slice(0, 1);
  return {
    id: e.id,
    iccid: e.iccid,
    sponsor: e.sponsor,
    status: e.status,
    suspendedBy: e.suspendedBy,
    installStatus: e.installStatus,
    installStatusRaw: e.installStatusRaw,
    resellerId: e.resellerId,
    resellerName: e.resellerId ? (s.resellers.find((r) => r.id === e.resellerId)?.companyName ?? null) : null,
    customerId: e.customerId,
    customerName: e.customerId ? (s.customers.find((c) => c.id === e.customerId)?.name ?? null) : null,
    label: e.label ?? null,
    plans,
    usedBytes: basis.reduce((a, p) => a + p.usedBytes, 0),
    limitBytes: basis.reduce((a, p) => a + p.limitBytes, 0),
    expiresAt: basis.map((p) => p.expiresAt).filter((x): x is string => !!x).sort().pop() ?? null,
    lastActivityAt: e.lastActivityAt,
    lastSeen: lastSeen(s, e),
    createdAt: e.createdAt,
  };
}

/** The eSIM's name as everyone sees it (customer · label, else "eSIM ••• 1234"). */
export function esimName(s: DState, e: DEsim) {
  return esimDisplayName({ iccid: e.iccid, label: e.label, customerName: e.customerId ? s.customers.find((c) => c.id === e.customerId)?.name : null });
}

/** Country and network of the most recent usage day, at the last activity time. Never coordinates. */
export function lastSeen(s: DState, e: DEsim): EsimLastSeen | null {
  const best = lastKnownNetwork(s, e.id);
  if (!best) return null;
  const n = NETWORK_BY_ID.get(best.networkId);
  if (!n) return null;
  return { iso2: n.iso2, country: n.country, operator: n.operator, at: e.lastActivityAt ?? `${best.date}T12:00:00Z` };
}

export function isLivePlan(state: PlanState) {
  return LIVE.includes(state);
}

/** The eSIMs of the wallet with a running package (the ones a stop or resume reaches). */
export function liveEsimsOf(s: DState, w: DWallet): string[] {
  const ids = new Set<string>();
  for (const p of s.packages) {
    if (p.state !== "active" && p.state !== "pending_activation") continue;
    if (packageOwner(s, p) !== w.resellerId) continue;
    if (!isLivePlan(planState(s, p))) continue;
    ids.add(p.esimId);
  }
  return [...ids];
}

export function resellerView(s: DState, r: DState["resellers"][number], showMarkup: boolean): Reseller {
  const w = walletOfReseller(s, r.id);
  return {
    id: r.id,
    companyName: r.companyName,
    contactName: r.contactName,
    email: r.email,
    phone: r.phone,
    status: r.status,
    markupPercent: showMarkup ? r.markupPercent : null,
    discountPercent: s.discounts.find((d) => d.resellerId === r.id && d.planId === null && d.status === "active")?.percent ?? null,
    wallet: walletSummary(s, w),
    esimCount: s.esims.filter((e) => e.resellerId === r.id).length,
    customerCount: s.customers.filter((c) => c.resellerId === r.id).length,
    assistantCount: s.users.filter((u) => u.role === "assistant" && u.resellerId === r.id).length,
    createdAt: r.createdAt,
  };
}

export function meFor(s: DState, u: DUser): Me {
  let permissions;
  if (u.role === "staff") permissions = effectivePermissions({ role: "staff", grants: s.staffRoles.find((r) => r.id === u.staffRoleId)?.grants ?? {} });
  else if (u.role === "assistant") permissions = effectivePermissions({ role: "assistant", grants: u.grants, reseller: effectivePermissions({ role: "reseller" }) });
  else permissions = effectivePermissions({ role: u.role });
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    email: u.email,
    role: u.role,
    resellerId: u.resellerId,
    resellerName: u.resellerId ? (s.resellers.find((r) => r.id === u.resellerId)?.companyName ?? null) : null,
    staffRoleName: u.staffRoleId ? (s.staffRoles.find((r) => r.id === u.staffRoleId)?.name ?? null) : null,
    permissions,
    mustChangePassword: u.mustChangePassword,
    mfaEnrolled: u.mfaEnrolled,
    hasPasskey: u.passkeys.length > 0,
    timeZone: "Asia/Colombo",
  };
}
