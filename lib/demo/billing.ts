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
 * - each stop and resume is kept (eSIM activity, reseller history, audit log);
 *   the levels Low / Critical / Stopped / Resumed are notified once per level
 *   to the people and channels of the notification settings (./credit-notify).
 * The same rules apply to the house wallet (direct sales).
 */
import { ApiError } from "@/lib/api/errors";
import { formatMoney } from "@/lib/platform/money";
import type { CreditStatus } from "@/lib/platform/status";
import { criteriaReached, LEVEL_RANK, levelChange, rawDaysLeft } from "@/lib/platform/credit-notifications";
import { creditFigures, creditStatus, liveEsimsOf, walletName, walletRules } from "./derive";
import { creditReminderTick, personalCheck, sendCreditNotification } from "./credit-notify";
import type { DLedger, DState, DWallet } from "./model";
import { round2 } from "./pricing";
import { demoIp } from "./ip";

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

const RANK = LEVEL_RANK;

/** "below 25% of the last top-up; about 2 days left" — the conditions a level reached. */
export function levelReason(s: DState, w: DWallet, level: "low" | "critical") {
  const rule = walletRules(s, w)[level];
  const f = creditFigures(s, w);
  const days = rawDaysLeft(f);
  const parts = criteriaReached(rule, f).map((c) =>
    c === "percent" ? `at or below ${rule.percent}% of the last top-up` : c === "amount" ? `at or below ${formatMoney(rule.amount!)}` : `${days !== null && days < 1 ? "less than a day" : `about ${Math.floor(days ?? 0)} day${Math.floor(days ?? 0) === 1 ? "" : "s"}`} left`,
  );
  return parts.join("; ");
}

/**
 * Checks the wallet's level after any change to its credit: a worse level
 * raises the alert and sends its notification (once per level); leaving
 * Stopped sends Resumed; a better level resolves the open alerts. Then the
 * reseller's personal threshold and any reminder due.
 */
export function creditAlertCheck(s: DState, w: DWallet) {
  const level = creditStatus(s, w);
  const before = w.alertedLevel;
  const change = levelChange(before, level);
  if (RANK[level] < RANK[before]) {
    w.alertedLevel = level;
    for (const a of s.alerts)
      if (a.status !== "resolved" && a.walletId === w.id && (a.type === "credit_low" || a.type === "credit_critical" || a.type === "credit_stopped") && RANK[a.type.slice(7) as CreditStatus] > RANK[level]) {
        a.status = "resolved";
        a.updatedAt = now();
      }
    if (change === "resumed") sendCreditNotification(s, w, "resumed");
  } else if (change && change !== "resumed") {
    w.alertedLevel = level;
    const name = walletName(s, w);
    const href = w.kind === "house" ? `/esim/wallets/${w.id}` : `/esim/resellers?tab=credit`;
    const credit = formatMoney(w.balance);
    const text: Record<"low" | "critical" | "stopped", { title: string; detail: string; severity: "warning" | "danger" }> = {
      low: { title: `Credit low: ${name}`, detail: `Credit is ${credit}: ${levelReason(s, w, "low")}.`, severity: "warning" },
      critical: { title: `Credit critical: ${name}`, detail: `Credit is ${credit}: ${levelReason(s, w, "critical")}. eSIMs stop when it reaches ${formatMoney(s.settings.creditStopThreshold)}.`, severity: "danger" },
      stopped: { title: `Stopped: no credit: ${name}`, detail: `Credit reached ${formatMoney(s.settings.creditStopThreshold)}. All ${w.kind === "house" ? "direct-sale " : ""}eSIMs stopped and new sales are blocked until a top-up.`, severity: "danger" },
    };
    const t = text[change];
    s.alerts.unshift({ id: `al${++s.seq}`, type: `credit_${change}`, severity: t.severity, title: t.title, detail: t.detail, resellerId: w.resellerId, walletId: w.id, esimId: null, href, ruleId: null, status: "open", createdAt: now(), updatedAt: now(), updatedBy: null });
    // email and in-app to the people the notification settings name (lib/demo/credit-notify)
    sendCreditNotification(s, w, change);
  }
  personalCheck(s, w);
  creditReminderTick(s);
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
