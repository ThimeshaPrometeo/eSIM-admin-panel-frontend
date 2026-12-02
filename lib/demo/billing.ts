/**
 * Wallet credit rules (spec 2.1, decided 2026-12-02: no reserves). Each
 * wallet is prepaid credit; every eSIM of the wallet uses data from it:
 * - a usage charge (estimated, then final overnight) is taken from the credit;
 *   the credit never goes below zero;
 * - when the credit reaches the stop threshold (Settings, default €0) every
 *   eSIM of the wallet stops: running packages show "Stopped: no credit",
 *   renewals pause, new sales and packages are refused;
 * - usage reported after the stop (reporting delay), or the part of a charge
 *   the credit couldn't cover, is recorded as an outstanding amount;
 * - a credit (top-up, adjustment, deposit) pays the outstanding amount first;
 *   once the credit is above the threshold everything resumes by itself;
 * - each stop and resume is kept (eSIM activity, reseller history, audit log)
 *   and the credit levels Low / Critical / Stopped alert the reseller (in-app
 *   and email) and the admins once per level.
 * The same rules apply to the house wallet (direct sales).
 */
import { ApiError } from "@/lib/api/errors";
import { formatMoney } from "@/lib/platform/money";
import type { CreditStatus } from "@/lib/platform/status";
import { creditStatus, liveEsimsOf, walletName } from "./derive";
import type { DLedger, DState, DWallet } from "./model";
import { round2 } from "./pricing";
import { demoIp } from "./ip";
import { notify, resellerAudience } from "./session";

const now = () => new Date().toISOString();

export function ledgerRow(s: DState, w: DWallet, row: { type: DLedger["type"]; amount: number; reference: string; description: string; estimated?: boolean | null; esimId?: string | null }) {
  // outstanding usage is owed, not taken from the credit
  if (row.type !== "usage_outstanding") w.balance = round2(w.balance + row.amount);
  s.ledger.push({
    id: `l${++s.seq}`,
    walletId: w.id,
    type: row.type,
    amount: round2(row.amount),
    balanceAfter: w.balance,
    reference: row.reference,
    description: row.description,
    estimated: row.estimated ?? null,
    esimId: row.esimId ?? null,
    createdAt: now(),
  });
}

function adminAudience(s: DState) {
  return s.users.filter((u) => u.role === "admin" && u.status === "active").map((u) => u.id);
}

function systemAudit(s: DState, actorId: string | null, action: string, w: DWallet, summary: string) {
  s.audit.unshift({ id: `a${++s.seq}`, actorId, action, entityType: "wallet", entityId: w.id, summary, resellerId: w.resellerId, createdAt: now(), ip: demoIp(actorId), changes: null });
}

/** Stops every eSIM of the wallet (the backend asks the supplier to stop data on each). */
function stopWallet(s: DState, w: DWallet, reference: string, actorId: string | null) {
  if (w.stoppedAt) return;
  w.stoppedAt = now();
  const esimIds = liveEsimsOf(s, w);
  s.creditEvents.push({ id: `ce${++s.seq}`, walletId: w.id, kind: "stopped", at: w.stoppedAt, esimIds, credit: w.balance, reference });
  systemAudit(s, actorId, "wallet.credit_stopped", w, `Credit ran out (${formatMoney(w.balance)}): ${esimIds.length} eSIM${esimIds.length === 1 ? "" : "s"} stopped, renewals paused, new sales blocked`);
}

/** Resumes the wallet's eSIMs: stopped packages continue and paused renewals proceed. */
function resumeWallet(s: DState, w: DWallet, reference: string, actorId: string | null) {
  if (!w.stoppedAt) return false;
  w.stoppedAt = null;
  const esimIds = liveEsimsOf(s, w);
  s.creditEvents.push({ id: `ce${++s.seq}`, walletId: w.id, kind: "resumed", at: now(), esimIds, credit: w.balance, reference });
  systemAudit(s, actorId, "wallet.credit_resumed", w, `Credit restored (${formatMoney(w.balance)}): ${esimIds.length} eSIM${esimIds.length === 1 ? "" : "s"} resumed`);
  return true;
}

const RANK: Record<CreditStatus, number> = { ok: 0, low: 1, critical: 2, stopped: 3 };

/**
 * Sends the credit alert when the wallet reaches a worse level (once per
 * level), and resolves the open ones when it recovers.
 */
export function creditAlertCheck(s: DState, w: DWallet) {
  const level = creditStatus(s, w);
  const before = w.alertedLevel;
  if (RANK[level] < RANK[before]) {
    w.alertedLevel = level;
    for (const a of s.alerts)
      if (a.status !== "resolved" && a.walletId === w.id && (a.type === "credit_low" || a.type === "credit_critical" || a.type === "credit_stopped") && RANK[a.type.slice(7) as CreditStatus] > RANK[level]) {
        a.status = "resolved";
        a.updatedAt = now();
      }
    return;
  }
  if (level === before || level === "ok") return;
  w.alertedLevel = level;
  const name = walletName(s, w);
  const href = w.kind === "house" ? `/esim/wallets/${w.id}` : `/esim/resellers?tab=credit`;
  const credit = formatMoney(w.balance);
  const text: Record<Exclude<CreditStatus, "ok">, { title: string; detail: string; severity: "warning" | "danger" }> = {
    low: { title: `Credit low: ${name}`, detail: `Credit is ${credit}, below ${s.settings.creditLowPercent}% of the last top-up.`, severity: "warning" },
    critical: { title: `Credit critical: ${name}`, detail: `Credit is ${credit}, below ${s.settings.creditCriticalPercent}% of the last top-up. eSIMs stop when it reaches ${formatMoney(s.settings.creditStopThreshold)}.`, severity: "danger" },
    stopped: { title: `Stopped: no credit: ${name}`, detail: `Credit reached ${formatMoney(s.settings.creditStopThreshold)}. All ${w.kind === "house" ? "direct-sale " : ""}eSIMs stopped and new sales are blocked until a top-up.`, severity: "danger" },
  };
  const t = text[level];
  s.alerts.unshift({ id: `al${++s.seq}`, type: `credit_${level}`, severity: t.severity, title: t.title, detail: t.detail, resellerId: w.resellerId, walletId: w.id, esimId: null, href, ruleId: null, status: "open", createdAt: now(), updatedAt: now(), updatedBy: null });
  // in-app here; the backend also emails the same people
  notify(s, adminAudience(s), t.title, `${t.detail} Emailed to the admins.`, href);
  if (w.resellerId) notify(s, resellerAudience(s, w.resellerId), level === "stopped" ? "Your eSIMs are stopped: no credit" : t.title.replace(`: ${name}`, ""), `${t.detail} We've emailed you too.`, "/esim/wallet");
}

/**
 * One eSIM's usage on one day, taken from the credit. While the wallet is
 * stopped it is recorded as outstanding; a charge the credit can't fully cover
 * takes the credit to zero, records the rest as outstanding and stops the wallet.
 */
export function chargeUsage(s: DState, w: DWallet, input: { esimId: string; date: string; amount: number; estimated: boolean; description?: string }) {
  const amount = round2(input.amount);
  if (amount <= 0) return { charged: 0, outstanding: 0 };
  const reference = `UC-${input.date}`;
  const description = input.description ?? `Data usage on ${input.date}`;
  let charged = 0;
  let owed = amount;
  if (!w.stoppedAt) {
    charged = round2(Math.min(amount, Math.max(0, w.balance)));
    owed = round2(amount - charged);
    if (charged > 0) ledgerRow(s, w, { type: "usage_charge", amount: -charged, reference, description, estimated: input.estimated, esimId: input.esimId });
  }
  if (owed > 0) {
    w.outstanding = round2(w.outstanding + owed);
    ledgerRow(s, w, { type: "usage_outstanding", amount: -owed, reference, description: `${description}: recorded as outstanding (credit stopped)`, estimated: input.estimated, esimId: input.esimId });
  }
  if (w.balance <= s.settings.creditStopThreshold + 1e-9 || w.outstanding > 0) stopWallet(s, w, reference, null);
  creditAlertCheck(s, w);
  return { charged, outstanding: owed };
}

/** A credit to a wallet: pays the outstanding amount first; above the threshold, the stopped eSIMs resume. */
export function creditWallet(s: DState, w: DWallet, amount: number, row: { type: "topup" | "adjustment" | "deposit"; reference: string; description: string }, actorId: string | null = null) {
  if (amount <= 0) throw new ApiError(400, "INVALID_AMOUNT", "Enter an amount above zero.");
  ledgerRow(s, w, { type: row.type, amount, reference: row.reference, description: row.description });
  let outstandingPaid = 0;
  if (w.outstanding > 0) {
    outstandingPaid = round2(Math.min(w.outstanding, w.balance));
    w.outstanding = round2(w.outstanding - outstandingPaid);
    if (outstandingPaid > 0) ledgerRow(s, w, { type: "outstanding_recovery", amount: -outstandingPaid, reference: row.reference, description: "Outstanding amount paid" });
  }
  const resumed = w.outstanding <= 0 && w.balance > s.settings.creditStopThreshold + 1e-9 ? resumeWallet(s, w, row.reference, actorId) : false;
  creditAlertCheck(s, w);
  return { outstandingPaid, resumed };
}

/** A manual debit adjustment: never below zero; reaching the threshold stops the wallet. */
export function debitWallet(s: DState, w: DWallet, amount: number, row: { reference: string; description: string }, actorId: string | null = null) {
  if (amount <= 0) throw new ApiError(400, "INVALID_AMOUNT", "Enter an amount above zero.");
  if (amount > w.balance + 1e-9) throw new ApiError(409, "INSUFFICIENT_CREDIT", `The credit is ${formatMoney(w.balance)}; a debit can't take it below zero.`);
  ledgerRow(s, w, { type: "adjustment", amount: -amount, reference: row.reference, description: row.description });
  if (w.balance <= s.settings.creditStopThreshold + 1e-9) stopWallet(s, w, row.reference, actorId);
  creditAlertCheck(s, w);
}

/** After the stop threshold changes: stop wallets now at or below it, resume the ones above it. */
export function applyStopThreshold(s: DState, actorId: string | null) {
  for (const w of s.wallets) {
    if (!w.stoppedAt && w.balance <= s.settings.creditStopThreshold + 1e-9) stopWallet(s, w, "SETTINGS", actorId);
    else if (w.stoppedAt && w.outstanding <= 0 && w.balance > s.settings.creditStopThreshold + 1e-9) resumeWallet(s, w, "SETTINGS", actorId);
    creditAlertCheck(s, w);
  }
}

/** New sales and packages: refused while the wallet is stopped (credit at or below the threshold). */
export function assertCanSell(s: DState, w: DWallet) {
  if (creditStatus(s, w) !== "stopped") return;
  throw new ApiError(
    409,
    "NO_CREDIT",
    w.kind === "house"
      ? `The house wallet is out of credit (${formatMoney(w.balance)}). Direct sales are blocked until an admin adds credit.`
      : `Your credit is ${formatMoney(w.balance)}${w.outstanding > 0 ? ` with ${formatMoney(w.outstanding)} outstanding` : ""}. New sales and packages are blocked until a top-up is approved.`,
    { credit: w.balance.toFixed(2), outstanding: w.outstanding.toFixed(2), walletKind: w.kind },
  );
}
