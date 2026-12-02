/**
 * Demo credit notifications (spec 8.15a; backlog BB-62 to BB-64): the
 * admin's defaults, per-reseller overrides, the reseller's own extras, the
 * sent log and the test email. Who may do what follows the backend:
 * - defaults and overrides: admins change them, staff see them;
 * - the reseller's own part: the reseller, or an assistant who manages the
 *   wallet (sees it and requests top-ups); other assistants with wallet
 *   access see it read only;
 * - the log: admins and staff see everything; the reseller side sees its own
 *   rows without our admins' addresses.
 */
import { ApiError } from "./errors";
import { applyStopThreshold, creditAlertCheck } from "@/lib/demo/billing";
import {
  effectiveRecipients,
  hasWalletAccess,
  managesOwnNotifications,
  ownerEmailLocked,
  personalCheck,
  resellerNotify,
  resellerNotifyRow,
  resellerPeople,
  deliveryNow,
  rowStatus,
} from "@/lib/demo/credit-notify";
import { walletName, walletOfReseller } from "@/lib/demo/derive";
import type { DSentNotification, DState } from "@/lib/demo/model";
import { read, write } from "@/lib/demo/run";
import { audit, authorize, caller, requireRole, type Caller } from "@/lib/demo/session";
import {
  emailVars,
  isEmail,
  NOTIFY_LEVELS,
  renderTemplate,
  SAMPLE_VARS,
  validateRules,
  type ChannelSet,
  type CreditNotificationSettings,
  type EmailTemplate,
  type LevelRules,
  type NotifyLang,
  type NotifyLevel,
  type RecipientSet,
} from "@/lib/platform/credit-notifications";
import { money } from "@/lib/platform/money";
import type {
  CreditNotificationSettingsView,
  MyCreditNotificationsInput,
  ResellerCreditNotifications,
  SentNotification,
  SentNotificationFilters,
  StaffRecipient,
  TestEmail,
} from "@/lib/platform/types";

const MAX_EXTRA = 5;

function tenantViewer() {
  const c = authorize("resellers");
  if (!c.tenant) throw new ApiError(403, "FORBIDDEN");
  return c;
}

function adminEditor() {
  const c = authorize("resellers", "manage");
  requireRole(c, "admin");
  return c;
}

function findReseller(c: Caller, id: string) {
  const r = c.s.resellers.find((x) => x.id === id);
  if (!r) throw new ApiError(404, "NOT_FOUND");
  return r;
}

function staffList(s: DState): StaffRecipient[] {
  return s.users
    .filter((u) => (u.role === "admin" || u.role === "staff") && u.status === "active" && !u.invitePending)
    .map((u) => ({ id: u.id, name: u.fullName, email: u.email, role: u.role as "admin" | "staff" }))
    .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === "admin" ? -1 : 1));
}

function validRecipients(s: DState, r: Record<NotifyLevel, RecipientSet>) {
  const staff = new Set(staffList(s).map((x) => x.id));
  for (const l of NOTIFY_LEVELS) {
    if (!r[l]) throw new ApiError(400, "INVALID_RECIPIENTS", "Every level needs its recipients.");
    for (const id of r[l].staffUserIds) if (!staff.has(id)) throw new ApiError(400, "INVALID_RECIPIENTS", "Choose admins and staff from the list.");
  }
}

function checkRules(r: LevelRules) {
  const problem = validateRules(r);
  if (problem) throw new ApiError(400, "CREDIT_THRESHOLDS", problem);
}

function resellerView(c: Caller, resellerId: string): ResellerCreditNotifications {
  const s = c.s;
  const r = findReseller(c, resellerId);
  const mine = resellerNotify(s, resellerId);
  const channels = s.creditNotify.channels;
  const people = resellerPeople(s, resellerId).map((u) => ({
    userId: u.id,
    name: u.fullName,
    email: u.email,
    role: u.role as "reseller" | "assistant",
    channels: Object.fromEntries(NOTIFY_LEVELS.map((l) => {
      const ch = mine.userChannels[u.id]?.[l] ?? { email: true, inApp: true };
      return [l, { email: ch.email || ownerEmailLocked(u, l), inApp: ch.inApp }];
    })) as Record<NotifyLevel, ChannelSet>,
  }));
  return {
    resellerId,
    resellerName: r.companyName,
    overridden: { rules: !!mine.rules, recipients: !!mine.recipients, at: mine.overriddenAt, by: mine.overriddenBy ? (s.users.find((u) => u.id === mine.overriddenBy)?.fullName ?? null) : null },
    rules: structuredClone(mine.rules ?? s.creditNotify.rules),
    recipients: structuredClone(effectiveRecipients(s, resellerId)),
    defaults: { rules: structuredClone(s.creditNotify.rules), recipients: structuredClone(s.creditNotify.recipients) },
    channels: structuredClone(channels),
    extraEmails: [...mine.extraEmails],
    personalThreshold: mine.personalThreshold ? { ...mine.personalThreshold } : null,
    language: mine.language,
    people,
    stopThreshold: money(s.settings.creditStopThreshold),
    canEditOwn: !c.tenant && managesOwnNotifications(c.u),
  };
}

function sentView(s: DState, n: DSentNotification, resellerSide: boolean, now: number): SentNotification | null {
  const recipients = n.recipients
    .filter((r) => !resellerSide || r.kind !== "staff")
    .map((r) => ({ name: r.name, address: r.address, kind: r.kind, status: deliveryNow(s, n, r, now), error: r.error ?? null }));
  if (!recipients.length) return null;
  const w = s.wallets.find((x) => x.id === n.walletId)!;
  return {
    id: n.id,
    at: n.at,
    walletId: n.walletId,
    resellerId: n.resellerId,
    resellerName: walletName(s, w),
    level: n.level,
    reminder: n.reminder,
    channel: n.channel,
    language: n.language,
    subject: n.subject,
    body: n.body,
    credit: money(n.credit),
    status: resellerSide ? rowStatusOf(recipients.map((r) => r.status)) : rowStatus(s, n, now),
    recipients,
  };
}

const rowStatusOf = (st: SentNotification["status"][]) => (["failed", "bounced", "queued", "sent", "delivered", "read"] as const).find((x) => st.includes(x)) ?? "delivered";

/** Re-check every wallet after rules or recipients change (levels may move; reminders may be due). */
function recheck(s: DState, actorId: string) {
  applyStopThreshold(s, actorId);
}

export const demoCreditNotifications = {
  getCreditNotificationSettings: () =>
    read((): CreditNotificationSettingsView => {
      const c = tenantViewer();
      return { ...structuredClone(c.s.creditNotify), staff: staffList(c.s), stopThreshold: money(c.s.settings.creditStopThreshold) };
    }),

  updateCreditNotificationSettings: (input: CreditNotificationSettings) =>
    write((): CreditNotificationSettingsView => {
      const c = adminEditor();
      checkRules(input.rules);
      validRecipients(c.s, input.recipients);
      if (!(input.reminder.everyHours >= 1 && input.reminder.everyHours <= 168)) throw new ApiError(400, "INVALID_REMINDER", "Remind every 1 to 168 hours.");
      for (const l of NOTIFY_LEVELS) {
        const t = input.templates.en[l];
        if (!t?.subject.trim() || !t.body.trim()) throw new ApiError(400, "INVALID_TEMPLATE", "Every English email needs a subject and a body.");
      }
      const before = c.s.creditNotify;
      const changed = (["rules", "recipients", "channels", "reminder", "adminDailySummary", "templates"] as const).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(input[k]));
      c.s.creditNotify = structuredClone({ rules: input.rules, recipients: input.recipients, channels: input.channels, reminder: input.reminder, adminDailySummary: input.adminDailySummary, templates: input.templates });
      if (changed.length) audit(c, "credit_notifications.updated", "settings", "credit_notifications", `Credit notification settings changed: ${changed.join(", ")}`, null);
      recheck(c.s, c.u.id);
      return { ...structuredClone(c.s.creditNotify), staff: staffList(c.s), stopThreshold: money(c.s.settings.creditStopThreshold) };
    }),

  getResellerCreditNotifications: (resellerId: string) =>
    read((): ResellerCreditNotifications => resellerView(tenantViewer(), resellerId)),

  /** Admin override of one reseller's rules and recipients (null = use the defaults). */
  updateResellerCreditOverrides: (resellerId: string, input: { rules: LevelRules | null; recipients: Record<NotifyLevel, RecipientSet> | null }) =>
    write((): ResellerCreditNotifications => {
      const c = adminEditor();
      const r = findReseller(c, resellerId);
      if (input.rules) checkRules(input.rules);
      if (input.recipients) validRecipients(c.s, input.recipients);
      const row = resellerNotifyRow(c.s, resellerId);
      row.rules = input.rules ? structuredClone(input.rules) : null;
      row.recipients = input.recipients ? structuredClone(input.recipients) : null;
      row.overriddenAt = row.rules || row.recipients ? new Date().toISOString() : null;
      row.overriddenBy = row.rules || row.recipients ? c.u.id : null;
      audit(c, "reseller.credit_notifications_overridden", "reseller", resellerId, `Credit alert ${[input.rules ? "thresholds" : null, input.recipients ? "recipients" : null].filter(Boolean).join(" and ") || "settings"} ${input.rules || input.recipients ? "overridden" : "reset to defaults"} for ${r.companyName}`, resellerId);
      creditAlertCheck(c.s, walletOfReseller(c.s, resellerId));
      return resellerView(c, resellerId);
    }),

  resetResellerCreditOverrides: (resellerId: string) =>
    write((): ResellerCreditNotifications => {
      const c = adminEditor();
      const r = findReseller(c, resellerId);
      const row = resellerNotifyRow(c.s, resellerId);
      row.rules = null;
      row.recipients = null;
      row.overriddenAt = null;
      row.overriddenBy = null;
      audit(c, "reseller.credit_notifications_reset", "reseller", resellerId, `Credit alerts reset to defaults for ${r.companyName}`, resellerId);
      creditAlertCheck(c.s, walletOfReseller(c.s, resellerId));
      return resellerView(c, resellerId);
    }),

  /** The reseller side: their own settings (needs wallet access). */
  getMyCreditNotifications: () =>
    read((): ResellerCreditNotifications => {
      const c = authorize("wallets");
      if (c.tenant || !c.resellerId || !hasWalletAccess(c.u)) throw new ApiError(403, "FORBIDDEN");
      return resellerView(c, c.resellerId);
    }),

  updateMyCreditNotifications: (input: MyCreditNotificationsInput) =>
    write((): ResellerCreditNotifications => {
      const c = authorize("wallets");
      if (c.tenant || !c.resellerId || !managesOwnNotifications(c.u)) throw new ApiError(403, "FORBIDDEN");
      const emails = [...new Set(input.extraEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
      if (emails.length > MAX_EXTRA) throw new ApiError(400, "TOO_MANY_RECIPIENTS", `Add at most ${MAX_EXTRA} extra addresses.`);
      const bad = emails.find((e) => !isEmail(e));
      if (bad) throw new ApiError(400, "INVALID_EMAIL", `"${bad}" isn't an email address.`);
      const t = input.personalThreshold;
      if (t && !(t.value > 0 && (t.kind === "amount" || t.value <= 60))) throw new ApiError(400, "INVALID_THRESHOLD", t.kind === "days" ? "Days left must be between 1 and 60." : "The amount must be above €0.");
      const people = new Map(resellerPeople(c.s, c.resellerId).map((u) => [u.id, u]));
      const channels: MyCreditNotificationsInput["userChannels"] = {};
      for (const [uid, levels] of Object.entries(input.userChannels)) {
        const u = people.get(uid);
        if (!u) continue;
        channels[uid] = {};
        for (const l of NOTIFY_LEVELS) {
          const ch = levels[l];
          if (!ch) continue;
          // Critical and Stopped emails to the owner can't be turned off
          channels[uid]![l] = { email: ch.email || ownerEmailLocked(u, l), inApp: ch.inApp };
        }
      }
      const row = resellerNotifyRow(c.s, c.resellerId);
      row.extraEmails = emails;
      row.personalThreshold = t ? { kind: t.kind, value: t.value } : null;
      row.language = input.language === "it" ? "it" : "en";
      row.userChannels = channels;
      audit(c, "reseller.notification_settings_changed", "reseller", c.resellerId, `Credit notification settings changed (${emails.length} extra address${emails.length === 1 ? "" : "es"}${t ? `, own alert at ${t.kind === "amount" ? `€${t.value}` : `${t.value} days left`}` : ""})`, c.resellerId);
      const w = walletOfReseller(c.s, c.resellerId);
      personalCheck(c.s, w);
      return resellerView(c, c.resellerId);
    }),

  listSentNotifications: (f: SentNotificationFilters = {}) =>
    read((): SentNotification[] => {
      const c = caller();
      const resellerSide = !c.tenant;
      if (c.tenant) tenantViewer();
      else if (!c.resellerId || !hasWalletAccess(c.u)) throw new ApiError(403, "FORBIDDEN");
      const scope = resellerSide ? c.resellerId : (f.resellerId ?? null);
      const now = Date.now();
      const q = f.q?.trim().toLowerCase();
      const out: SentNotification[] = [];
      for (const n of c.s.sentNotifications) {
        if (scope && n.resellerId !== scope) continue;
        if (resellerSide && n.level === "summary") continue;
        if (f.level && n.level !== f.level) continue;
        if (f.channel && n.channel !== f.channel) continue;
        const v = sentView(c.s, n, resellerSide, now);
        if (!v) continue;
        if (f.status && v.status !== f.status) continue;
        if (q && !`${v.resellerName} ${v.subject} ${v.recipients.map((r) => `${r.name ?? ""} ${r.address}`).join(" ")}`.toLowerCase().includes(q)) continue;
        out.push(v);
      }
      return out.sort((a, b) => b.at.localeCompare(a.at));
    }),

  /** Demo: renders the email with sample values and "sends" it to the caller (shown in a preview). */
  sendTestCreditEmail: (input: { level: NotifyLevel; language: NotifyLang; template: EmailTemplate }) =>
    read((): TestEmail => {
      const c = adminEditor();
      if (!input.template.subject.trim() || !input.template.body.trim()) throw new ApiError(400, "INVALID_TEMPLATE", "Add a subject and a body first.");
      const vars = emailVars(input.language, SAMPLE_VARS);
      return { to: c.u.email, subject: `[Test] ${renderTemplate(input.template.subject, vars)}`, body: renderTemplate(input.template.body, vars), language: input.language };
    }),
};

export type CreditNotificationsApi = typeof demoCreditNotifications;
