/**
 * Package template form (the supplier's "Prepaid package template", OCS):
 * the field types, wording helpers and the one validation used by the
 * step-by-step wizard and by "Show all fields" alike.
 *
 * Data-only v1: MOC, MTC, MO-SMS and MT-SMS are not shown and sent empty; the
 * supplier's Reseller field is our supplier reseller account (filled by the
 * backend); the Destination list is not used.
 */
import { numberLocale } from "@/lib/i18n/store";
import { tr } from "@/lib/i18n/translate";
import type { SponsorId } from "./sponsors";

/** 1 GB as the supplier counts it: 1,073,741,824 bytes. */
export const GB_BYTES = 1073741824;

export function gbToBytes(gb: number): number {
  return Math.round(gb * GB_BYTES);
}

/** The speed limits the supplier offers, in kbit/s. */
export const SPEED_LIMITS_KBPS = [128, 256, 384, 512, 1024, 3072, 5120, 7680, 10240, 20480, 51200, 102400] as const;

/** "512 kbit/s", "1 Mbit/s", "7.5 Mbit/s", "100 Mbit/s". */
export function formatSpeed(kbps: number): string {
  if (kbps < 1024) return `${kbps} kbit/s`;
  const m = kbps / 1024;
  return `${Number.isInteger(m) ? m : Number(m.toFixed(1))} Mbit/s`;
}

export const MAX_THRESHOLDS = 4;

export type Throttling = {
  /** Rising by % of data used; at each, the speed is limited to `kbps`. */
  thresholds: { percent: number; kbps: number }[];
  /** "If the speed limit can't be applied": keep using without limit, or block the package. */
  onFail: "keep" | "block";
};

export type RecurringPeriod = "daily" | "weekly" | "monthly";

export type Recurring = {
  period: RecurringPeriod;
  /** Every N periods. */
  every: number;
  /** Packages in the series, the first included (null = renews until stopped; monthly only). */
  renewals: number | null;
  /** Carry over unused data to the next package. */
  carryOver: boolean;
};

/* Whole phrases per period, so each can be translated (lib/i18n). */
const PERIOD_TITLE: Record<RecurringPeriod, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
const EVERY_N: Record<RecurringPeriod, string> = { daily: "Every {n} days", weekly: "Every {n} weeks", monthly: "Every {n} months" };
const RENEWS: Record<RecurringPeriod, [string, string]> = {
  daily: ["Renews daily", "Renews every {n} days"],
  weekly: ["Renews weekly", "Renews every {n} weeks"],
  monthly: ["Renews monthly", "Renews every {n} months"],
};
const RENEWS_LOWER: Record<RecurringPeriod, [string, string]> = {
  daily: ["renews daily", "renews every {n} days"],
  weekly: ["renews weekly", "renews every {n} weeks"],
  monthly: ["renews monthly", "renews every {n} months"],
};
const A_PERIOD: Record<RecurringPeriod, [string, string]> = {
  daily: ["{gb} a day until stopped", "{gb} every {n} days until stopped"],
  weekly: ["{gb} a week until stopped", "{gb} every {n} weeks until stopped"],
  monthly: ["{gb} a month until stopped", "{gb} every {n} months until stopped"],
};

/** List column: "Monthly x 6", "Monthly, until stopped", "Every 2 weeks x 4"; "-" if not recurring. */
export function recurringShort(r: Recurring | null): string {
  if (!r) return "-";
  const head = r.every === 1 ? tr(PERIOD_TITLE[r.period]) : tr(EVERY_N[r.period], { n: r.every });
  return r.renewals === null ? tr("{head}, until stopped", { head }) : `${head} x ${r.renewals}`;
}

/** "Renews monthly, 6 times; unused data is carried over." */
export function recurringSummary(r: Recurring | null): string {
  if (!r) return tr("Doesn't renew: one package.");
  const [one, many] = RENEWS[r.period];
  const how = r.every === 1 ? tr(one) : tr(many, { n: r.every });
  const times = r.renewals === null ? tr("until stopped") : tr(r.renewals === 1 ? "{n} time" : "{n} times", { n: r.renewals });
  return tr(r.carryOver ? "{how}, {times}; unused data is carried over." : "{how}, {times}; unused data is not carried over.", { how, times });
}

/** Days between packages of a series (a month counted as the template's validity, at least 28 days). */
export function periodDays(r: Recurring, validityDays: number): number {
  const base = r.period === "daily" ? 1 : r.period === "weekly" ? 7 : Math.max(28, validityDays);
  return base * r.every;
}

/**
 * The whole series: "7 x 30 GB = 210 GB over about 7 months". Until stopped:
 * "30 GB a month until stopped". One-off: "30 GB, one package".
 */
export function totalCommitment(r: Recurring | null, dataBytes: number, validityDays: number): string {
  const gb = (b: number) => `${Number((b / GB_BYTES).toFixed(2)).toLocaleString(numberLocale())} GB`;
  if (!r) return tr("{gb}, one package", { gb: gb(dataBytes) });
  if (r.renewals === null) return tr(A_PERIOD[r.period][r.every === 1 ? 0 : 1], { gb: gb(dataBytes), n: r.every });
  const days = periodDays(r, validityDays) * r.renewals;
  const span = r.period === "monthly" ? r.every * r.renewals : r.period === "weekly" ? r.every * r.renewals : days;
  const spanKey = r.period === "monthly" ? ["{n} month", "{n} months"] : r.period === "weekly" ? ["{n} week", "{n} weeks"] : ["{n} day", "{n} days"];
  return tr("{n} x {gb} = {total} over about {span}", { n: r.renewals, gb: gb(dataBytes), total: gb(dataBytes * r.renewals), span: tr(spanKey[span === 1 ? 0 : 1]!, { n: span }) });
}

/** One package of a simulated series: its number, start date (YYYY-MM-DD) and expected cost. */
export type SimulatedPackage = { index: number; startsOn: string; expectedCost: number; label: string };

function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * "Simulate": from a start date, each package of the series with its date and
 * expected cost (usage is charged per MB from the credit). Until stopped shows
 * the first `limit` packages.
 */
export function simulateSeries(r: Recurring | null, validityDays: number, startsOn: string, expectedCost: number, limit = 12): SimulatedPackage[] {
  const n = r ? Math.min(r.renewals ?? limit, limit) : 1;
  const step = r ? periodDays(r, validityDays) : validityDays;
  const unit = !r || r.period === "monthly" ? "Month" : r.period === "daily" ? "Day" : "Week";
  return Array.from({ length: n }, (_, i) => ({
    index: i + 1,
    startsOn: addDaysIso(startsOn, i * step),
    expectedCost,
    label: r ? (r.renewals ? tr(`${unit} {i} of {n}`, { i: i + 1, n: r.renewals }) : tr(`${unit} {i}`, { i: i + 1 })) : tr("One package"),
  }));
}

/** "6 x 5 GB, renews monthly" (the total commitment shown when assigning a package). */
export function commitment(r: Recurring | null, dataLabel: string): string {
  if (!r) return tr("{gb}, one package", { gb: dataLabel });
  const [one, many] = RENEWS_LOWER[r.period];
  const how = r.every === 1 ? tr(one) : tr(many, { n: r.every });
  return r.renewals === null ? tr("{data}, {how} until stopped", { data: dataLabel, how }) : `${r.renewals} x ${dataLabel}, ${how}`;
}

// ------------------------------------------------------------- lifecycle

/**
 * Our lifecycle of a template (not the supplier's): Draft (being prepared,
 * not sellable), Available (resellers can assign it), Retired (no new sales,
 * hidden from resellers; packages already assigned keep working). Nothing is
 * ever deleted here: deleting exists only in the supplier portal.
 */
export type TemplateStatus = "draft" | "available" | "retired";

export const TEMPLATE_STATUS_LABEL: Record<TemplateStatus, string> = { draft: "Draft", available: "Available", retired: "Retired" };

/** What a status change does, or why it isn't allowed. `packages`: packages ever assigned from the template. */
export function statusChange(from: TemplateStatus, to: TemplateStatus, packages: number): { allowed: true; effect: string } | { allowed: false; reason: string } {
  if (from === to) return { allowed: false, reason: tr("It's already {status}.", { status: tr(TEMPLATE_STATUS_LABEL[to]) }) };
  if (to === "available")
    return { allowed: true, effect: tr(from === "draft" ? "Resellers allowed to sell it can assign packages from it at once." : "It's offered again: resellers allowed to sell it can assign new packages.") };
  if (to === "retired") {
    if (from === "draft") return { allowed: false, reason: tr("A draft was never sold: keep it as a draft or make it available.") };
    return { allowed: true, effect: tr("No new sales and hidden from resellers. Packages already assigned keep working, and their renewals continue.") };
  }
  // back to draft
  if (packages > 0) return { allowed: false, reason: tr("Packages were already assigned from it, so it can't go back to Draft. Retire it instead.") };
  return { allowed: true, effect: tr("Not sellable while you prepare it; resellers no longer see it.") };
}

/** Templates a reseller may see and assign. */
export function isSellable(status: TemplateStatus): boolean {
  return status === "available";
}

// ------------------------------------------------------------------ the form

export type TemplateFormValues = {
  name: string;
  sponsor: SponsorId | "";
  zoneId: string;
  /** Informational "Cost (€)"; empty = none. */
  costEur: string;
  /** When an eSIM has several packages, this decides which is used first (supplier field). */
  priority: string;
  hotspot: boolean;
  validityDays: string;
  dataGb: string;
  throttlingOn: boolean;
  thresholds: { percent: string; kbps: string }[];
  onFail: Throttling["onFail"] | "";
  recurringOn: boolean;
  period: RecurringPeriod;
  every: string;
  /** Empty = until stopped (monthly only). */
  renewals: string;
  carryOver: boolean;
  /** Our lifecycle at creation: prepare it as a Draft, or make it Available at once. */
  status: Exclude<TemplateStatus, "retired">;
  /** "all" or the reseller ids allowed to assign it. */
  resellers: "all" | string[];
};

export const EMPTY_TEMPLATE: TemplateFormValues = {
  name: "",
  sponsor: "",
  zoneId: "",
  costEur: "",
  priority: "1",
  hotspot: true,
  validityDays: "",
  dataGb: "",
  throttlingOn: false,
  thresholds: [{ percent: "", kbps: "" }],
  onFail: "",
  recurringOn: false,
  period: "monthly",
  every: "1",
  renewals: "",
  carryOver: false,
  status: "available",
  resellers: "all",
};

export type TemplateStep = "general" | "traffic" | "throttling" | "recurring" | "review";
export const TEMPLATE_STEPS: { id: TemplateStep; label: string }[] = [
  { id: "general", label: "General" },
  { id: "traffic", label: "Traffic" },
  { id: "throttling", label: "Throttling" },
  { id: "recurring", label: "Recurring" },
  { id: "review", label: "Review" },
];

/** What the API takes (`POST /plans`, `PATCH /plans/:id`). */
export type TemplateInput = {
  name: string;
  sponsor: SponsorId;
  zoneId: string;
  costEur: number | null;
  priority: number;
  /**
   * The supplier's destination list: not set from here (data-only v1), shown
   * read only when a template has one, and sent back unchanged on edit.
   */
  destinationList?: string | null;
  hotspot: boolean;
  validityDays: number;
  dataBytes: number;
  throttling: Throttling | null;
  recurring: Recurring | null;
  status: TemplateStatus;
  allowedResellerIds: string[] | null;
};

/** Field → message; keys name the field (thresholds: `thresholds.0.percent`). */
export type TemplateErrors = Record<string, string>;

const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
const isInt = (n: number | null): n is number => n !== null && Number.isInteger(n);

/** Which step a field is on (the wizard opens the first step with an error). */
export function stepOf(field: string): TemplateStep {
  if (["name", "sponsor", "zoneId", "costEur", "priority"].includes(field)) return "general";
  if (["hotspot", "validityDays", "dataGb"].includes(field)) return "traffic";
  if (field.startsWith("thresholds") || field === "onFail") return "throttling";
  if (["period", "every", "renewals"].includes(field)) return "recurring";
  return "review";
}

/**
 * The same checks for the wizard and for "Show all fields". `zones` are the
 * location zones with their sponsor (a zone must belong to the chosen sponsor).
 */
export function validateTemplate(f: TemplateFormValues, zones: readonly { id: string; sponsor: SponsorId }[]): TemplateErrors {
  const e: TemplateErrors = {};
  // 1. General info
  if (!f.name.trim()) e.name = tr("Enter a template name.");
  else if (f.name.trim().length > 64) e.name = tr("Keep the name to 64 characters.");
  if (!f.sponsor) e.sponsor = tr("Choose the eSIM sponsor.");
  if (!f.zoneId) e.zoneId = tr("Choose a location zone.");
  else if (f.sponsor && zones.find((z) => z.id === f.zoneId)?.sponsor !== f.sponsor) e.zoneId = tr("This zone doesn't belong to {sponsor}.", { sponsor: f.sponsor });
  const cost = num(f.costEur);
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) e.costEur = tr("Enter an amount of €0 or more, or leave it empty.");
  const prio = num(f.priority);
  if (prio === null) e.priority = tr("Enter a priority (1 is the default).");
  else if (!isInt(prio) || prio < 1 || prio > 99) e.priority = tr("Enter a whole number from 1 to 99.");

  // 2. Traffic
  const days = num(f.validityDays);
  if (days === null) e.validityDays = tr("Enter how many days the package is valid.");
  else if (!isInt(days) || days < 1 || days > 3650) e.validityDays = tr("Enter whole days, 1 to 3650.");
  const gb = num(f.dataGb);
  if (gb === null) e.dataGb = tr("Enter the data in GB.");
  else if (!Number.isFinite(gb) || gb <= 0) e.dataGb = tr("Enter more than 0 GB.");
  else if (gb > 1000) e.dataGb = tr("Enter at most 1000 GB.");

  // 3. Throttling: up to 4 rising thresholds, each a % with its limit
  if (f.throttlingOn) {
    const rows = f.thresholds.slice(0, MAX_THRESHOLDS);
    if (f.thresholds.length > MAX_THRESHOLDS) e.thresholds = tr("At most {n} thresholds.", { n: MAX_THRESHOLDS });
    if (!rows.some((r) => r.percent.trim() || r.kbps)) e["thresholds.0.percent"] = tr("Add at least one threshold.");
    let last = 0;
    rows.forEach((r, i) => {
      const hasP = r.percent.trim() !== "";
      const hasL = r.kbps !== "";
      if (!hasP && !hasL) return;
      if (hasP && !hasL) e[`thresholds.${i}.kbps`] = tr("Choose the speed limit for this %.");
      if (!hasP && hasL) e[`thresholds.${i}.percent`] = tr("Enter the % of data used for this limit.");
      if (hasL && !SPEED_LIMITS_KBPS.includes(Number(r.kbps) as (typeof SPEED_LIMITS_KBPS)[number])) e[`thresholds.${i}.kbps`] = tr("Choose one of the offered limits.");
      if (hasP) {
        const p = num(r.percent);
        if (!isInt(p) || p < 1 || p > 100) e[`thresholds.${i}.percent`] = tr("Enter a whole % from 1 to 100.");
        else if (p <= last) e[`thresholds.${i}.percent`] = tr("Thresholds must rise: enter a higher % than the one above.");
        else last = p;
      }
    });
    if (!f.onFail) e.onFail = tr("Choose what happens if the speed limit can't be applied.");
  }

  // 4. Recurring
  if (f.recurringOn) {
    const every = num(f.every);
    if (!isInt(every) || every < 1 || every > 365) e.every = tr("Enter a whole number of periods, 1 or more.");
    const n = num(f.renewals);
    if (n === null) {
      if (f.period !== "monthly") e.renewals = tr("Enter the number of renewals (renewing until stopped is only for monthly).");
    } else if (!isInt(n) || n < 1 || n > 120) e.renewals = tr("Enter a whole number from 1 to 120, or leave it empty for monthly.");
  }

  // 5. Review (ours)
  if (f.resellers !== "all" && f.resellers.length === 0) e.resellers = tr("Choose at least one reseller, or allow all.");
  return e;
}

/** The validated form as API input (call only when `validateTemplate` found nothing). */
export function toTemplateInput(f: TemplateFormValues): TemplateInput {
  const thresholds = f.thresholds
    .slice(0, MAX_THRESHOLDS)
    .filter((r) => r.percent.trim() && r.kbps)
    .map((r) => ({ percent: Number(r.percent), kbps: Number(r.kbps) }));
  return {
    name: f.name.trim(),
    sponsor: f.sponsor as SponsorId,
    zoneId: f.zoneId,
    costEur: num(f.costEur),
    priority: Number(f.priority),
    hotspot: f.hotspot,
    validityDays: Number(f.validityDays),
    dataBytes: gbToBytes(Number(f.dataGb.replace(",", "."))),
    throttling: f.throttlingOn ? { thresholds, onFail: f.onFail as Throttling["onFail"] } : null,
    recurring: f.recurringOn ? { period: f.period, every: Number(f.every), renewals: num(f.renewals), carryOver: f.carryOver } : null,
    status: f.status,
    allowedResellerIds: f.resellers === "all" ? null : [...f.resellers],
  };
}

/** An existing template as form values (editing). */
export function fromTemplate(t: TemplateInput): TemplateFormValues {
  const gb = t.dataBytes / GB_BYTES;
  return {
    name: t.name,
    sponsor: t.sponsor,
    zoneId: t.zoneId,
    costEur: t.costEur === null ? "" : String(t.costEur),
    priority: String(t.priority),
    hotspot: t.hotspot,
    validityDays: String(t.validityDays),
    dataGb: String(Number(gb.toFixed(3))),
    throttlingOn: !!t.throttling,
    thresholds: t.throttling?.thresholds.length ? t.throttling.thresholds.map((x) => ({ percent: String(x.percent), kbps: String(x.kbps) })) : [{ percent: "", kbps: "" }],
    onFail: t.throttling?.onFail ?? "",
    recurringOn: !!t.recurring,
    period: t.recurring?.period ?? "monthly",
    every: String(t.recurring?.every ?? 1),
    renewals: t.recurring?.renewals == null ? "" : String(t.recurring.renewals),
    carryOver: t.recurring?.carryOver ?? false,
    status: t.status === "draft" ? "draft" : "available",
    resellers: t.allowedResellerIds ?? "all",
  };
}

/** Who a change reaches: live packages, eSIMs with a running series, and their resellers. */
export type TemplateReach = { activePackages: number; runningSeries: number; resellers: number };

const esimCount = (n: number) => tr(n === 1 ? "{n} eSIM" : "{n} eSIMs", { n });

/**
 * What saving a change does, shown before saving (the supplier's rules, OCS):
 * most fields apply to new packages only; hotspot reaches live packages at
 * their next charging cycle; turning recurring off stops future renewals.
 * Empty when nothing changed.
 */
export function changeImpact(before: TemplateInput, after: TemplateInput, reach: TemplateReach): string[] {
  const out: string[] = [];
  const same = (k: keyof TemplateInput) => JSON.stringify(before[k] ?? null) === JSON.stringify(after[k] ?? null);
  const newOnly = (["name", "zoneId", "costEur", "priority", "validityDays", "dataBytes", "throttling"] as const).filter((k) => !same(k));
  const recurringEdited = !!before.recurring && !!after.recurring && !same("recurring");
  if (newOnly.length || recurringEdited || (!before.recurring && after.recurring)) out.push(tr("Applies to new packages only. Packages already assigned keep what they have."));
  if (!same("hotspot"))
    out.push(
      reach.activePackages
        ? tr(reach.activePackages === 1 ? "Hotspot change applies to {n} active package at their next charging cycle." : "Hotspot change applies to {n} active packages at their next charging cycle.", { n: reach.activePackages })
        : tr("Hotspot change applies to new packages (no active packages now)."),
    );
  if (before.recurring && !after.recurring)
    out.push(
      reach.runningSeries
        ? reach.resellers
          ? tr("Turning recurring off stops future renewals for {esims} across {resellers}.", { esims: esimCount(reach.runningSeries), resellers: tr(reach.resellers === 1 ? "{n} reseller" : "{n} resellers", { n: reach.resellers }) })
          : tr("Turning recurring off stops future renewals for {esims}.", { esims: esimCount(reach.runningSeries) })
        : tr("Turning recurring off: no eSIM is renewing now."),
    );
  if (!same("zoneId")) out.push(tr("The price range follows the new zone for new packages (see backend question BB-41 for packages already sold)."));
  if (!same("allowedResellerIds")) out.push(tr("Resellers no longer allowed can't assign new packages; packages they already sold keep working."));
  return out;
}

/**
 * The supplier's rules shown as warnings when editing (OCS behaviour):
 * what a change does to packages already assigned.
 */
export function editWarnings(before: TemplateInput, after: TemplateInput): string[] {
  const w: string[] = [];
  if (before.hotspot !== after.hotspot) w.push(tr("Hotspot changes apply to all existing packages at the next charging cycle."));
  if (before.recurring && after.recurring && (before.recurring.period !== after.recurring.period || before.recurring.every !== after.recurring.every || before.recurring.renewals !== after.recurring.renewals))
    w.push(tr("Changing the recurring frequency or the number of renewals only affects new packages."));
  if (before.recurring && !after.recurring) w.push(tr("Turning recurring off stops future renewals for everyone on this template."));
  return w;
}
