/**
 * eSIM rules shared by the pages and the demo store: the display name,
 * search, the order packages are used in, which eSIMs a bulk action reaches,
 * when an eSIM can be transferred, and the support tools' limits.
 */
import { rules } from "./permissions";
import { isLive } from "./plan-state";
import type { PlanState } from "./status";
import type { Esim, EsimPlan, Me } from "./types";

type Who = Pick<Me, "role" | "permissions"> | null | undefined;

// ------------------------------------------------------------------ names

/** "<Customer> · <label>", the customer or the label alone, else "eSIM ••• <last 4 of ICCID>". */
export function esimDisplayName(e: { iccid: string; customerName?: string | null; label?: string | null }): string {
  const customer = e.customerName?.trim() || null;
  const label = e.label?.trim() || null;
  if (customer && label) return `${customer} · ${label}`;
  if (customer || label) return (customer ?? label)!;
  return `eSIM ••• ${e.iccid.slice(-4)}`;
}

export const LABEL_MAX = 40;

/** The fields a search looks in. */
export type EsimSearchFields = {
  iccid: string;
  label?: string | null;
  customerName?: string | null;
  imsi?: string | null;
  msisdn?: string | null;
  activationCode?: string | null;
};

/**
 * Matches label, customer name, the full ICCID or its last digits, IMSI,
 * phone number and activation code. Case, spaces, dashes and a leading "+"
 * are ignored for the numbers and the code.
 */
export function esimMatches(query: string, e: EsimSearchFields): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const text = [e.label, e.customerName].filter(Boolean).map((x) => x!.toLowerCase());
  if (text.some((t) => t.includes(q))) return true;
  const compact = q.replace(/[\s\-+]/g, "");
  if (!compact) return false;
  const codes = [e.iccid, e.imsi, e.msisdn, e.activationCode].filter(Boolean).map((x) => x!.toLowerCase().replace(/[\s\-+]/g, ""));
  return codes.some((c) => c.includes(compact));
}

// ------------------------------------------------------- package usage order

const GROUP: Record<PlanState, number> = {
  active: 0,
  pending_first_use: 1,
  stopped_no_credit: 2,
  blocked_by_admin: 2,
  expired: 3,
  ended: 3,
};

type OrderPlan = Pick<EsimPlan, "state" | "priority" | "startedAt" | "activationDate" | "createdAt" | "expiresAt">;

/**
 * Our best estimate of the order packages are used in: active (template
 * priority, then start date), then pending first use / scheduled, then
 * stopped (no credit) or blocked, then ended (most recent first). The supplier
 * decides the real order (BB-46).
 */
export function packageUsageOrder<P extends OrderPlan>(plans: readonly P[]): P[] {
  return [...plans].sort((a, b) => {
    const g = GROUP[a.state] - GROUP[b.state];
    if (g) return g;
    const group = GROUP[a.state];
    if (group === 3) return (b.expiresAt ?? b.createdAt).localeCompare(a.expiresAt ?? a.createdAt);
    if (group === 2) return a.createdAt.localeCompare(b.createdAt);
    const p = (a.priority ?? 1) - (b.priority ?? 1);
    if (p) return p;
    const start = (x: P) => (group === 0 ? (x.startedAt ?? x.createdAt) : (x.activationDate ?? x.createdAt));
    return start(a).localeCompare(start(b));
  });
}

/** The package the phone uses now (or will use next): the first in usage order if it can carry data. */
export function usedFirst<P extends OrderPlan & { id: string }>(plans: readonly P[]): P | null {
  const first = packageUsageOrder(plans)[0];
  return first && GROUP[first.state] <= 1 ? first : null;
}

/** "Current package" on the list: the first in usage order among current ones, else the newest. */
export function currentPackage<P extends OrderPlan>(plans: readonly P[]): P | null {
  const ordered = packageUsageOrder(plans);
  const live = ordered.filter((p) => isLive(p.state));
  if (live.length) return live[0]!;
  return [...plans].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/**
 * The eSIM page's package sections: the package in use ("Used first"), the
 * other current ones (waiting, scheduled, stopped: no credit, blocked, other
 * active) in usage order, and the ended ones (most recent first). A recurring
 * series shows as its newest package; its past months are in the history.
 */
export function groupPackages<P extends OrderPlan & { id: string }>(plans: readonly P[]): { current: P | null; others: P[]; history: P[] } {
  const ordered = packageUsageOrder(plans);
  const current = usedFirst(plans);
  return {
    current,
    others: ordered.filter((p) => p !== current && isLive(p.state)),
    history: ordered.filter((p) => !isLive(p.state)),
  };
}

export const USED_FIRST_TOOLTIP = "Order is decided by the supplier using the template's priority and the zone the phone is in; this is our best estimate.";

// ------------------------------------------------------------- bulk actions

export type BulkAction = "suspend" | "reactivate" | "assign";
type BulkEsim = Pick<Esim, "id" | "iccid" | "status" | "suspendedBy" | "sponsor" | "customerName" | "label">;

/** Why one eSIM is left out of a bulk action, or null when it's included. Same rules as the single actions. */
export function bulkSkipReason(me: Who, e: BulkEsim, action: BulkAction, opts: { sponsor?: string | null } = {}): string | null {
  if (e.status === "END_OF_LIFE") return "End of life";
  switch (action) {
    case "suspend":
      if (!rules.canManageEsims(me)) return "You can't suspend eSIMs";
      if (e.status === "SUSPENDED") return "Already suspended";
      return null;
    case "reactivate":
      if (!rules.canManageEsims(me)) return "You can't reactivate eSIMs";
      if (e.status !== "SUSPENDED") return "Not suspended";
      if (!rules.canReactivate(me, e.suspendedBy)) return e.suspendedBy === "rule" ? "Suspended by an alert rule; only an administrator can reactivate it" : "Suspended by an administrator; only an administrator can reactivate it";
      return null;
    case "assign":
      if (!rules.canSell(me)) return "You can't assign packages";
      if (opts.sponsor && e.sponsor !== opts.sponsor) return `This is an ${e.sponsor} eSIM; the template is ${opts.sponsor}`;
      return null;
  }
}

export function bulkEligibility<E extends BulkEsim>(me: Who, esims: readonly E[], action: BulkAction, opts: { sponsor?: string | null } = {}) {
  const eligible: E[] = [];
  const skipped: { esim: E; reason: string }[] = [];
  for (const e of esims) {
    const reason = bulkSkipReason(me, e, action, opts);
    if (reason) skipped.push({ esim: e, reason });
    else eligible.push(e);
  }
  return { eligible, skipped };
}

/** Skipped eSIMs grouped by reason: "Already suspended (3)". */
export function groupReasons(skipped: readonly { reason: string }[]): { reason: string; count: number }[] {
  const m = new Map<string, number>();
  for (const s of skipped) m.set(s.reason, (m.get(s.reason) ?? 0) + 1);
  return [...m.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

// ----------------------------------------------------------------- transfer

const BLOCKING: PlanState[] = ["active", "pending_first_use", "stopped_no_credit", "blocked_by_admin"];

/**
 * Packages that stop a transfer: running, not started yet, stopped (no credit),
 * blocked, or in a recurring series that still renews. Each with the reason.
 */
export function transferBlockers<P extends Pick<EsimPlan, "id" | "name" | "state" | "renewal">>(plans: readonly P[]): { plan: P; reason: string }[] {
  const out: { plan: P; reason: string }[] = [];
  for (const p of plans) {
    if (p.state === "active") out.push({ plan: p, reason: "Active" });
    else if (p.state === "pending_first_use") out.push({ plan: p, reason: "Not started yet (its usage goes to the current owner's credit)" });
    else if (p.state === "stopped_no_credit") out.push({ plan: p, reason: "Stopped: no credit" });
    else if (BLOCKING.includes(p.state)) out.push({ plan: p, reason: "Blocked" });
    else if (p.renewal?.status === "running") out.push({ plan: p, reason: "Renewals still running" });
  }
  return out;
}

/** Why a transfer to `to` (reseller id, or null = direct sales) is refused, or null when allowed. */
export function transferRefusal(e: Pick<Esim, "status" | "resellerId" | "plans">, to: string | null): string | null {
  if (e.status === "END_OF_LIFE") return "This eSIM is at end of life.";
  if (e.resellerId === to) return to ? "The eSIM already belongs to this reseller." : "The eSIM is already a direct sale.";
  const b = transferBlockers(e.plans);
  if (b.length) return `End or move ${b.length === 1 ? "this package" : `these ${b.length} packages`} first: ${b.map((x) => `${x.plan.name} (${x.reason.toLowerCase()})`).join(", ")}.`;
  return null;
}

// ------------------------------------------------------------ support tools

/** Speed limit choices in kbit/s; null = unlimited. */
export const SPEED_LIMITS: (number | null)[] = [32, 64, 128, 256, 384, 512, 1024, 2048, 3072, 5120, 7680, 10240, 20480, 51200, 102400, null];

export function formatSpeed(kbps: number | null): string {
  if (kbps === null) return "Unlimited";
  if (kbps < 1024) return `${kbps} kbit/s`;
  const m = kbps / 1024;
  return `${Number.isInteger(m) ? m : m.toFixed(1)} Mbit/s`;
}

// GSM 03.38 basic set and its extension table (the extension characters count twice)
const GSM_BASIC = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€\f";

/** One SMS: 160 GSM characters, or 70 when the text has other characters (accents outside GSM, emoji). */
export function smsInfo(text: string): { encoding: "gsm" | "unicode"; length: number; limit: number; over: boolean } {
  const chars = [...text];
  const gsm = chars.every((c) => GSM_BASIC.includes(c) || GSM_EXT.includes(c));
  const length = gsm ? chars.reduce((n, c) => n + (GSM_EXT.includes(c) ? 2 : 1), 0) : text.length;
  const limit = gsm ? 160 : 70;
  return { encoding: gsm ? "gsm" : "unicode", length, limit, over: length > limit };
}

/** Alphanumeric sender: 1–11 letters, digits or spaces, at least one letter. */
export function isValidSender(sender: string): boolean {
  return /^[A-Za-z0-9 ]{1,11}$/.test(sender) && /[A-Za-z]/.test(sender) && sender.trim() === sender;
}

/** "•••• 1234" for a masked identifier. */
export function maskLast4(last4: string | null): string | null {
  return last4 ? `•••• ${last4}` : null;
}
