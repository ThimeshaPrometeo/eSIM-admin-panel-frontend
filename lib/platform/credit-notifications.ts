/**
 * Credit notifications (spec 8.15a, decided 2026-12-02): who hears about a
 * wallet's credit level, how and when. Pure rules shared by the demo store
 * (which plays the backend's notification job) and the settings screens
 * (live preview, validation). Nothing here formats money for display.
 *
 * - Levels: Low and Critical are reached when ANY of their enabled criteria
 *   is (credit at or below a % of the last top-up, at or below a fixed €
 *   amount, or estimated days left at or below N). Stopped = the credit is at
 *   the stop threshold; Resumed = a top-up brought it back above it.
 * - A level is sent once when reached; no repeats while the wallet stays
 *   there. Optional reminders every N hours while Critical or Stopped.
 */
import type { CreditStatus } from "./status";

export type NotifyLevel = "low" | "critical" | "stopped" | "resumed";
export const NOTIFY_LEVELS: readonly NotifyLevel[] = ["low", "critical", "stopped", "resumed"];
/** A row of the sent log: a level, the reseller's own threshold, or the admins' daily summary. */
export type LogLevel = NotifyLevel | "personal" | "summary";
export type NotifyLang = "en" | "it";
export const NOTIFY_LANGS: readonly NotifyLang[] = ["en", "it"];

/** Each criterion is optional (null = off). */
export type LevelRule = { percent: number | null; amount: number | null; days: number | null };
export type LevelRules = { low: LevelRule; critical: LevelRule };
export type Criterion = keyof LevelRule;

export type RecipientSet = {
  /** The reseller's owner account. */
  owner: boolean;
  /** Assistants with access to the wallet. */
  assistants: boolean;
  /** Extra email addresses the reseller added. */
  extraEmails: boolean;
  /** Our admins and staff who get it (user ids). */
  staffUserIds: string[];
};
export type ChannelSet = { email: boolean; inApp: boolean };
export type EmailTemplate = { subject: string; body: string };

export type CreditNotificationSettings = {
  rules: LevelRules;
  recipients: Record<NotifyLevel, RecipientSet>;
  channels: Record<NotifyLevel, ChannelSet>;
  /** Reminders while Critical or Stopped (default off, every 24 hours). */
  reminder: { enabled: boolean; everyHours: number };
  /** Admins and staff get one email a day (08:00) instead of one per notification. */
  adminDailySummary: boolean;
  /** Per language; an empty Italian template falls back to English. */
  templates: Record<NotifyLang, Record<NotifyLevel, EmailTemplate>>;
};

/** The reseller's own early warning: one extra threshold, for their own people. */
export type PersonalThreshold = { kind: "amount" | "days"; value: number };

export type RecipientKind = "owner" | "assistant" | "extra" | "staff";
export type DeliveryStatus = "queued" | "sent" | "delivered" | "read" | "bounced" | "failed";

export const PLACEHOLDERS = ["reseller", "credit", "days_left", "topup_link", "stop_threshold"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

export const DEFAULT_RULES: LevelRules = {
  low: { percent: 25, amount: 50, days: 3 },
  critical: { percent: 10, amount: 20, days: 1 },
};

export const DEFAULT_TEMPLATES: Record<NotifyLang, Record<NotifyLevel, EmailTemplate>> = {
  en: {
    low: {
      subject: "Credit low: {reseller}",
      body: "Hello,\n\nThe prepaid credit of {reseller} is {credit}, about {days_left} at current usage.\n\nTop up soon so your eSIMs keep working: {topup_link}\n\nAt {stop_threshold} every eSIM stops and new sales are blocked until a top-up.",
    },
    critical: {
      subject: "Credit critical: {reseller}",
      body: "Hello,\n\nThe prepaid credit of {reseller} is down to {credit}, about {days_left} at current usage.\n\nYour eSIMs stop when it reaches {stop_threshold}. Top up now: {topup_link}",
    },
    stopped: {
      subject: "eSIMs stopped: no credit ({reseller})",
      body: "Hello,\n\nThe credit of {reseller} reached {stop_threshold}. Every eSIM has stopped using data, renewals are paused and new sales are blocked.\n\nTop up to resume them at once; any outstanding usage is taken first: {topup_link}",
    },
    resumed: {
      subject: "eSIMs resumed: {reseller}",
      body: "Hello,\n\nThanks for your top-up. The credit of {reseller} is {credit} and every eSIM is working again; paused renewals proceed.",
    },
  },
  it: {
    low: {
      subject: "Credito basso: {reseller}",
      body: "Salve,\n\nil credito prepagato di {reseller} è {credit}, circa {days_left} al consumo attuale.\n\nRicarica presto perché le tue eSIM continuino a funzionare: {topup_link}\n\nA {stop_threshold} tutte le eSIM si fermano e le nuove vendite sono bloccate fino a una ricarica.",
    },
    critical: {
      subject: "Credito critico: {reseller}",
      body: "Salve,\n\nil credito prepagato di {reseller} è sceso a {credit}, circa {days_left} al consumo attuale.\n\nLe tue eSIM si fermano a {stop_threshold}. Ricarica ora: {topup_link}",
    },
    stopped: {
      subject: "eSIM ferme: credito esaurito ({reseller})",
      body: "Salve,\n\nil credito di {reseller} ha raggiunto {stop_threshold}. Tutte le eSIM hanno smesso di usare dati, i rinnovi sono in pausa e le nuove vendite sono bloccate.\n\nRicarica per riattivarle subito; il consumo insoluto viene scalato per primo: {topup_link}",
    },
    resumed: {
      subject: "eSIM riattivate: {reseller}",
      body: "Salve,\n\ngrazie per la ricarica. Il credito di {reseller} è {credit} e tutte le eSIM funzionano di nuovo; i rinnovi in pausa riprendono.",
    },
  },
};

/** The personal threshold's email (fixed text; it isn't one of the admin's levels). */
export const PERSONAL_TEMPLATE: Record<NotifyLang, EmailTemplate> = {
  en: { subject: "Your credit alert: {reseller}", body: "Hello,\n\nThe credit of {reseller} reached the alert you set: it is {credit}, about {days_left} at current usage.\n\nTop up: {topup_link}" },
  it: { subject: "Il tuo avviso di credito: {reseller}", body: "Salve,\n\nil credito di {reseller} ha raggiunto l'avviso che hai impostato: è {credit}, circa {days_left} al consumo attuale.\n\nRicarica: {topup_link}" },
};

/** Admins and staff on Critical and Stopped (the default); the reseller side on every level. */
export function defaultRecipients(adminIds: string[]): Record<NotifyLevel, RecipientSet> {
  const set = (staff: boolean): RecipientSet => ({ owner: true, assistants: true, extraEmails: true, staffUserIds: staff ? [...adminIds] : [] });
  return { low: set(false), critical: set(true), stopped: set(true), resumed: set(false) };
}

export function defaultChannels(): Record<NotifyLevel, ChannelSet> {
  return { low: { email: true, inApp: true }, critical: { email: true, inApp: true }, stopped: { email: true, inApp: true }, resumed: { email: true, inApp: true } };
}

export function defaultNotificationSettings(adminIds: string[]): CreditNotificationSettings {
  return {
    rules: structuredClone(DEFAULT_RULES),
    recipients: defaultRecipients(adminIds),
    channels: defaultChannels(),
    reminder: { enabled: false, everyHours: 24 },
    adminDailySummary: false,
    templates: structuredClone(DEFAULT_TEMPLATES),
  };
}

// ------------------------------------------------------------------ levels

/** What the rules look at: the credit, the last top-up, usage per day and the stop threshold. */
export type CreditFigures = {
  credit: number;
  /** Stopped by the wallet (at the threshold, or an outstanding amount owed). */
  stopped: boolean;
  lastTopup: number;
  /** Average daily usage charge, last 7 days (0 = no usage). */
  avgDaily: number;
  stopThreshold: number;
};

/** Estimated days left (unrounded); null when there is no usage. */
export function rawDaysLeft(f: Pick<CreditFigures, "credit" | "avgDaily" | "stopThreshold">) {
  return f.avgDaily > 0 ? Math.max(0, f.credit - f.stopThreshold) / f.avgDaily : null;
}

/** The criteria of a rule the figures have reached (empty = not reached). */
export function criteriaReached(rule: LevelRule, f: CreditFigures): Criterion[] {
  const hit: Criterion[] = [];
  const eps = 1e-9;
  if (rule.percent !== null && f.lastTopup > 0 && f.credit <= (f.lastTopup * rule.percent) / 100 + eps) hit.push("percent");
  if (rule.amount !== null && f.credit <= rule.amount + eps) hit.push("amount");
  const days = rawDaysLeft(f);
  if (rule.days !== null && days !== null && days <= rule.days + eps) hit.push("days");
  return hit;
}

/**
 * The € credit at which a rule triggers (the highest of its enabled
 * criteria: % of the last top-up, the amount, or days left × usage a day
 * above the stop threshold). 0 when nothing is enabled.
 */
export function levelAmount(rule: LevelRule, f: Omit<CreditFigures, "credit" | "stopped">) {
  const parts: number[] = [];
  if (rule.percent !== null && f.lastTopup > 0) parts.push((f.lastTopup * rule.percent) / 100);
  if (rule.amount !== null) parts.push(rule.amount);
  if (rule.days !== null && f.avgDaily > 0) parts.push(f.stopThreshold + rule.days * f.avgDaily);
  return parts.length ? Math.max(...parts) : 0;
}

/** OK / Low / Critical with ANY criterion; Stopped at the stop threshold. */
export function classifyCredit(f: CreditFigures, rules: LevelRules): CreditStatus {
  if (f.stopped || f.credit <= f.stopThreshold + 1e-9) return "stopped";
  if (criteriaReached(rules.critical, f).length) return "critical";
  if (criteriaReached(rules.low, f).length) return "low";
  return "ok";
}

export const LEVEL_RANK: Record<CreditStatus, number> = { ok: 0, low: 1, critical: 2, stopped: 3 };

/**
 * What to send when the wallet's level moves from `before` to `now` (once per
 * level: nothing while it stays; a jump from OK to Critical sends Critical
 * only; leaving Stopped sends Resumed). `before` is the level last notified.
 */
export function levelChange(before: CreditStatus, now: CreditStatus): NotifyLevel | null {
  if (now === before) return null;
  if (before === "stopped" && now !== "stopped") return "resumed";
  if (LEVEL_RANK[now] > LEVEL_RANK[before]) return now === "ok" ? null : now;
  return null;
}

/** A reminder is due while Critical or Stopped, `everyHours` after the last one sent for that level. */
export function reminderDue(level: CreditStatus, lastSentAt: string | null | undefined, now: Date, reminder: CreditNotificationSettings["reminder"]) {
  if (!reminder.enabled || (level !== "critical" && level !== "stopped") || !lastSentAt) return false;
  return now.getTime() - Date.parse(lastSentAt) >= reminder.everyHours * 3600000 - 1000;
}

/** The reseller's own threshold: credit at or below the amount, or days left at or below the number. */
export function personalReached(t: PersonalThreshold | null, f: CreditFigures) {
  if (!t || f.stopped) return false;
  if (t.kind === "amount") return f.credit <= t.value + 1e-9;
  const d = rawDaysLeft(f);
  return d !== null && d <= t.value + 1e-9;
}

/** Plain-language problems with a set of rules (null = fine). */
export function validateRules(r: LevelRules): string | null {
  for (const [name, rule] of [["Low", r.low], ["Critical", r.critical]] as const) {
    if (rule.percent === null && rule.amount === null && rule.days === null) return `${name} needs at least one condition.`;
    if (rule.percent !== null && !(rule.percent > 0 && rule.percent <= 100)) return `${name}: the share of the last top-up must be between 1% and 100%.`;
    if (rule.amount !== null && !(rule.amount > 0)) return `${name}: the amount must be above €0.`;
    if (rule.days !== null && !(rule.days > 0 && rule.days <= 60)) return `${name}: days left must be between 1 and 60.`;
  }
  const below = (a: number | null, b: number | null) => a === null || b === null || a < b;
  if (!below(r.critical.percent, r.low.percent) || !below(r.critical.amount, r.low.amount) || !below(r.critical.days, r.low.days))
    return "Each Critical condition must be below the same Low condition.";
  return null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function isEmail(s: string) {
  return EMAIL.test(s.trim());
}

// ------------------------------------------------------------------ templates

/** Fills `{placeholder}`s; unknown names stay as written. */
export function renderTemplate(text: string, vars: Partial<Record<Placeholder, string>>) {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? (vars[k as Placeholder] ?? m) : m));
}

/** Placeholders in a text that aren't known (shown as a warning in the editor). */
export function unknownPlaceholders(text: string) {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).filter((k) => !(PLACEHOLDERS as readonly string[]).includes(k)))];
}

/** The template for a level and language; an empty Italian one falls back to English. */
export function templateFor(templates: CreditNotificationSettings["templates"], level: NotifyLevel | "personal", lang: NotifyLang): EmailTemplate {
  if (level === "personal") return PERSONAL_TEMPLATE[lang];
  const t = templates[lang]?.[level];
  return t && t.subject.trim() && t.body.trim() ? t : templates.en[level];
}

/** The row status from its recipients: the worst one wins. */
export function overallDelivery(statuses: DeliveryStatus[]): DeliveryStatus {
  const order: DeliveryStatus[] = ["failed", "bounced", "queued", "sent", "delivered", "read"];
  for (const s of order) if (statuses.includes(s)) return s;
  return "delivered";
}

const EMAIL_LOCALE: Record<NotifyLang, string> = { en: "en-GB", it: "it-IT" };

/** Money in an email's language ("€1,234.50" / "1.234,50 €"), independent of the interface language. */
export function emailMoney(n: number, lang: NotifyLang) {
  return new Intl.NumberFormat(EMAIL_LOCALE[lang], { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

/** "about 4 days" in an email's language. */
export function emailDaysLeft(days: number | null, lang: NotifyLang) {
  const it = lang === "it";
  if (days === null) return it ? "nessun consumo negli ultimi 7 giorni" : "no usage in the last 7 days";
  if (days < 1) return it ? "meno di un giorno" : "less than a day";
  const n = Math.floor(days);
  if (n > 365) return it ? "oltre un anno" : "over a year";
  return it ? `circa ${n} ${n === 1 ? "giorno" : "giorni"}` : `about ${n} ${n === 1 ? "day" : "days"}`;
}

/** The placeholder values for one wallet, in the email's language. */
export function emailVars(lang: NotifyLang, x: { reseller: string; credit: number; daysLeft: number | null; stopThreshold: number; topupLink: string }): Record<Placeholder, string> {
  return {
    reseller: x.reseller,
    credit: emailMoney(x.credit, lang),
    days_left: emailDaysLeft(x.daysLeft, lang),
    topup_link: x.topupLink,
    stop_threshold: emailMoney(x.stopThreshold, lang),
  };
}

/** Sample values for the template preview and the test email. */
export const SAMPLE_VARS = { reseller: "Lanka Roam Travels", credit: 49.02, daysLeft: 0.6, stopThreshold: 0, topupLink: "https://portal.example/esim/wallet?topup=1" };
