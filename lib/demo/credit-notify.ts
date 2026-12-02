/**
 * The credit notification job (demo stand-in for the backend; backlog BB-64):
 * after each change to a wallet's credit it checks the level and sends each
 * level once (Low, Critical, Stopped, Resumed), the reseller's personal
 * threshold, and reminders while Critical or Stopped. Who gets it and on which
 * channel come from the defaults, the reseller's overrides and each person's
 * own choices. Every send is written to the "Sent notifications" log.
 *
 * Demo delivery: in-app is delivered at once (read when the person reads it);
 * an email is "sent" for a minute, then "delivered", except to a mistyped
 * domain, which bounces; admin emails in the daily summary wait for 08:00.
 */
import {
  classifyCredit,
  emailMoney,
  emailVars,
  levelChange,
  overallDelivery,
  personalReached,
  rawDaysLeft,
  reminderDue,
  renderTemplate,
  templateFor,
  type ChannelSet,
  type CreditFigures,
  type DeliveryStatus,
  type LogLevel,
  type NotifyLang,
  type NotifyLevel,
  type RecipientKind,
  type RecipientSet,
} from "@/lib/platform/credit-notifications";
import { addDays, dateInZone } from "@/lib/platform/dates";
import type { CreditStatus } from "@/lib/platform/status";
import { avgDailySpend, creditFigures, creditStatus, walletName, walletRules } from "./derive";
import type { DResellerNotify, DSentNotification, DState, DUser, DWallet } from "./model";

/** A reseller's notification settings (defaults when they never changed anything). */
export function resellerNotify(s: DState, resellerId: string): DResellerNotify {
  return (
    s.resellerNotify[resellerId] ?? {
      rules: null,
      recipients: null,
      extraEmails: [],
      personalThreshold: null,
      language: "en",
      userChannels: {},
      overriddenAt: null,
      overriddenBy: null,
    }
  );
}

/** Writable: creates the reseller's row on first change. */
export function resellerNotifyRow(s: DState, resellerId: string): DResellerNotify {
  return (s.resellerNotify[resellerId] ??= resellerNotify(s, resellerId));
}

export function effectiveRecipients(s: DState, resellerId: string | null): Record<NotifyLevel, RecipientSet> {
  return (resellerId ? s.resellerNotify[resellerId]?.recipients : null) ?? s.creditNotify.recipients;
}

/** Can sign in and get mail: active, not waiting for an invitation. */
const reachable = (u: DUser) => u.status === "active" && !u.invitePending;

/** The reseller, or an assistant with access to the wallet. */
export function hasWalletAccess(u: DUser) {
  return u.role === "reseller" || (u.role === "assistant" && !!u.grants.wallets && u.grants.wallets !== "none");
}

/** Who may change the reseller's notification settings: the reseller, or an assistant who manages the wallet (sees it and requests top-ups). */
export function managesOwnNotifications(u: DUser) {
  return u.role === "reseller" || (u.role === "assistant" && hasWalletAccess(u) && u.grants.topup_requests === "manage");
}

/** The reseller's people who can get credit notifications (owner first). */
export function resellerPeople(s: DState, resellerId: string) {
  return s.users.filter((u) => u.resellerId === resellerId && reachable(u) && hasWalletAccess(u)).sort((a, b) => (a.role === b.role ? a.fullName.localeCompare(b.fullName) : a.role === "reseller" ? -1 : 1));
}

/** The owner can't turn off Critical and Stopped emails. */
export function ownerEmailLocked(u: Pick<DUser, "role">, level: NotifyLevel | "personal") {
  return u.role === "reseller" && (level === "critical" || level === "stopped");
}

export type PlannedRecipient = { userId: string | null; name: string | null; address: string; kind: RecipientKind };
export type Plan = { email: PlannedRecipient[]; inApp: PlannedRecipient[]; summary: PlannedRecipient[] };

/**
 * Who gets a level of this wallet, on which channel: the level's recipients
 * (the reseller's override or the defaults) and channels, narrowed by each
 * of the reseller's people's own choices. The house wallet goes to admins
 * and staff only. The personal threshold goes to the reseller's side only
 * and follows Low's channels.
 */
export function planRecipients(s: DState, w: DWallet, level: NotifyLevel | "personal"): Plan {
  const plan: Plan = { email: [], inApp: [], summary: [] };
  const base: NotifyLevel = level === "personal" ? "low" : level;
  const rs = effectiveRecipients(s, w.resellerId)[base];
  const ch = s.creditNotify.channels[base];
  if (w.resellerId) {
    const mine = resellerNotify(s, w.resellerId);
    for (const u of resellerPeople(s, w.resellerId)) {
      const kind: RecipientKind = u.role === "reseller" ? "owner" : "assistant";
      if (level !== "personal" && !(kind === "owner" ? rs.owner : rs.assistants)) continue;
      const pref: ChannelSet = mine.userChannels[u.id]?.[base] ?? { email: true, inApp: true };
      const r = { userId: u.id, name: u.fullName, address: u.email, kind };
      if (ch.email && (pref.email || ownerEmailLocked(u, base))) plan.email.push(r);
      if (ch.inApp && pref.inApp) plan.inApp.push({ ...r, address: u.username });
    }
    if ((level === "personal" || rs.extraEmails) && ch.email) for (const e of mine.extraEmails) plan.email.push({ userId: null, name: null, address: e, kind: "extra" });
  }
  if (level !== "personal")
    for (const id of rs.staffUserIds) {
      const u = s.users.find((x) => x.id === id && (x.role === "admin" || x.role === "staff") && reachable(x));
      if (!u) continue;
      const r = { userId: u.id, name: u.fullName, address: u.email, kind: "staff" as const };
      if (ch.email) (s.creditNotify.adminDailySummary ? plan.summary : plan.email).push(r);
      if (ch.inApp) plan.inApp.push({ ...r, address: u.username });
    }
  return plan;
}

/** Demo delivery: a mistyped domain bounces; anything else is delivered. */
const BOUNCES = /@[^@]*\.(exmaple|exampel|con)$/i;
function emailOutcome(address: string): { status: DeliveryStatus; error: string | null } {
  return BOUNCES.test(address) ? { status: "bounced", error: "Mailbox not found (550 5.1.1)" } : { status: "sent", error: null };
}

/** The address of the panel in links (the demo's own origin). */
function portal() {
  return typeof window === "undefined" ? "https://panel.example" : window.location.origin;
}

function topupLink(w: DWallet) {
  return w.kind === "house" ? `${portal()}/esim/wallets/${w.id}` : `${portal()}/esim/wallet`;
}

/** The in-app line under the title. */
function inAppBody(level: LogLevel, v: ReturnType<typeof emailVars>, s: DState, w: DWallet) {
  const personal = w.resellerId ? resellerNotify(s, w.resellerId).personalThreshold : null;
  switch (level) {
    case "stopped":
      return `Credit reached ${v.stop_threshold}. Every eSIM stopped and new sales are blocked until a top-up.`;
    case "resumed":
      return `Credit is ${v.credit}; every eSIM is working again.`;
    case "personal":
      return `Credit is ${v.credit}: it reached your alert at ${personal?.kind === "days" ? `${personal.value} day${personal.value === 1 ? "" : "s"} left` : emailMoney(personal?.value ?? 0, "en")}.`;
    default:
      return `Credit is ${v.credit}, ${v.days_left} at current usage.`;
  }
}

export type SendOptions = {
  at?: string;
  reminder?: boolean;
  /** Replaying history: the credit and days left at that moment. */
  credit?: number;
  daysLeft?: number | null;
  /** In-app notifications older than this are already read. */
  readBefore?: string;
};

/**
 * Sends one level of one wallet to everyone planned, and logs it (one row per
 * channel). Returns the rows written.
 */
export function sendCreditNotification(s: DState, w: DWallet, level: NotifyLevel | "personal", o: SendOptions = {}): DSentNotification[] {
  const at = o.at ?? new Date().toISOString();
  const lang: NotifyLang = w.resellerId ? resellerNotify(s, w.resellerId).language : "en";
  const f = creditFigures(s, w);
  const credit = o.credit ?? w.balance;
  const vars = emailVars(lang, {
    reseller: walletName(s, w),
    credit,
    daysLeft: o.daysLeft !== undefined ? o.daysLeft : rawDaysLeft({ ...f, credit }),
    stopThreshold: s.settings.creditStopThreshold,
    topupLink: topupLink(w),
  });
  const tpl = templateFor(s.creditNotify.templates, level, lang);
  const prefix = o.reminder ? (lang === "it" ? "Promemoria: " : "Reminder: ") : "";
  const subject = prefix + renderTemplate(tpl.subject, vars);
  const body = renderTemplate(tpl.body, vars);
  const plan = planRecipients(s, w, level);
  const rows: DSentNotification[] = [];
  const row = (channel: DSentNotification["channel"], recipients: DSentNotification["recipients"]) => {
    if (!recipients.length) return;
    const r: DSentNotification = { id: `sn${++s.seq}`, at, walletId: w.id, resellerId: w.resellerId, level, reminder: !!o.reminder, channel, language: lang, subject, body, credit, recipients };
    s.sentNotifications.unshift(r);
    rows.push(r);
  };
  row("email", [
    ...plan.email.map((p) => ({ ...p, ...emailOutcome(p.address) })),
    ...plan.summary.map((p) => ({ ...p, status: "queued" as const, error: null })),
  ]);
  // in-app: one notification per person (in English, like every in-app message); their reading it shows as "read"
  const inApp: DSentNotification["recipients"] = [];
  const text = inAppBody(level, emailVars("en", { reseller: vars.reseller, credit, daysLeft: o.daysLeft !== undefined ? o.daysLeft : rawDaysLeft({ ...f, credit }), stopThreshold: s.settings.creditStopThreshold, topupLink: "" }), s, w);
  const enSubject = (o.reminder ? "Reminder: " : "") + renderTemplate(templateFor(s.creditNotify.templates, level, "en").subject, { reseller: vars.reseller });
  for (const p of plan.inApp) {
    const id = `n${++s.seq}`;
    const staff = p.kind === "staff";
    const href = staff ? (w.kind === "house" ? `/esim/wallets/${w.id}` : `/esim/resellers/${w.resellerId}?tab=credit`) : "/esim/wallet";
    s.notifications.unshift({ id, userId: p.userId!, title: enSubject, body: text, href, createdAt: at, read: !!o.readBefore && at < o.readBefore });
    inApp.push({ ...p, status: "delivered", error: null, notificationId: id });
  }
  row("in_app", inApp);
  if (level !== "personal") (w.notifiedAt ??= {})[level] = at;
  return rows;
}

/** The personal threshold: sent once when reached, armed again when the credit goes back above it. */
export function personalCheck(s: DState, w: DWallet, o: SendOptions & { figures?: CreditFigures } = {}) {
  if (!w.resellerId) return;
  const t = resellerNotify(s, w.resellerId).personalThreshold;
  const reached = personalReached(t, o.figures ?? creditFigures(s, w));
  if (reached && !w.personalAlerted) {
    w.personalAlerted = true;
    sendCreditNotification(s, w, "personal", o);
  } else if (!reached) w.personalAlerted = false;
}

/** Reminders while Critical or Stopped, every N hours from the last send of that level. */
export function creditReminderTick(s: DState, now = new Date()) {
  for (const w of s.wallets) {
    const level = creditStatus(s, w);
    if (level !== "critical" && level !== "stopped") continue;
    // a reminder only for the level the wallet was notified of
    if (w.alertedLevel !== level) continue;
    if (reminderDue(level, w.notifiedAt?.[level], now, s.creditNotify.reminder)) sendCreditNotification(s, w, level, { reminder: true, at: now.toISOString() });
  }
}

// ------------------------------------------------------------------ the log as people see it

const COLOMBO_OFFSET = 330 * 60000;

/** The daily summary goes out at 08:00 (Asia/Colombo) after the notification. */
export function summaryTimeAfter(at: string) {
  const local = new Date(Date.parse(at) + COLOMBO_OFFSET);
  const day = local.toISOString().slice(0, 10);
  const eight = Date.parse(`${day}T08:00:00Z`) - COLOMBO_OFFSET;
  return new Date(eight > Date.parse(at) ? eight : Date.parse(`${addDays(day, 1)}T08:00:00Z`) - COLOMBO_OFFSET).toISOString();
}

/** A recipient's delivery status now (an email leaves "sent" after a minute; queued summaries go at 08:00; in-app is "read" once read). */
export function deliveryNow(s: DState, row: DSentNotification, r: DSentNotification["recipients"][number], now = Date.now()): DeliveryStatus {
  if (r.status === "sent") return now - Date.parse(row.at) > 60000 ? "delivered" : "sent";
  if (r.status === "queued") return now >= Date.parse(summaryTimeAfter(row.at)) ? "delivered" : "queued";
  if (row.channel === "in_app") {
    const n = r.notificationId ? s.notifications.find((x) => x.id === r.notificationId) : undefined;
    return n?.read ? "read" : "delivered";
  }
  return r.status;
}

export function rowStatus(s: DState, row: DSentNotification, now = Date.now()) {
  return overallDelivery(row.recipients.map((r) => deliveryNow(s, row, r, now)));
}

// ------------------------------------------------------------------ demo history

/**
 * The demo's sent log: walks each wallet's ledger with the same rules (the
 * credit after each change, the last top-up then, the 7 days of usage before
 * that day, the stops and resumes) and sends what the job would have sent
 * from `since` on. Earlier changes only set the level.
 */
export function replayCreditHistory(s: DState, since: string, readBefore: string) {
  for (const w of s.wallets) {
    const rules = walletRules(s, w);
    const rows = s.ledger.filter((l) => l.walletId === w.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const events = s.creditEvents.filter((e) => e.walletId === w.id).sort((a, b) => a.at.localeCompare(b.at));
    let level: CreditStatus = "ok";
    let lastTop = 0;
    w.personalAlerted = false;
    for (let i = 0; i < rows.length; ) {
      const at = rows[i]!.createdAt;
      let credit = 0;
      for (; i < rows.length && rows[i]!.createdAt === at; i++) {
        const l = rows[i]!;
        if (l.amount > 0 && (l.type === "topup" || l.type === "deposit" || l.type === "adjustment")) lastTop = l.amount;
        credit = l.balanceAfter;
      }
      const last = events.filter((e) => e.at <= at).at(-1);
      const figures: CreditFigures = { credit, stopped: last?.kind === "stopped", lastTopup: lastTop, avgDaily: avgDailySpend(s, w, dateInZone(new Date(at))), stopThreshold: s.settings.creditStopThreshold };
      const now = classifyCredit(figures, rules);
      const change = levelChange(level, now);
      level = now;
      if (at < since) {
        w.personalAlerted = w.resellerId ? personalReached(resellerNotify(s, w.resellerId).personalThreshold, figures) : false;
        continue;
      }
      const o = { at, credit, daysLeft: rawDaysLeft(figures), readBefore };
      if (change) sendCreditNotification(s, w, change, o);
      personalCheck(s, w, { ...o, figures });
    }
    w.alertedLevel = level;
  }
}
