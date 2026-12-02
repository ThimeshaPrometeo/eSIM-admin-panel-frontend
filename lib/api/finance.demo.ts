/**
 * Demo finance (spec 8.32): simulator, charge breakdown,
 * profit report, price and markup history, invoices and statements,
 * settings. Every figure comes from lib/demo/rating (rated usage lines) or
 * from today's rates through the same formula:
 *
 *   reseller price per MB = Yesim €/MB × (1 + markup) × (1 − discount)
 */
import type { SponsorId } from "@/lib/platform/sponsors";
import { ApiError } from "./errors";
import { CATALOGUE, NETWORK_BY_ID, sponsorCost } from "@/lib/demo/catalogue";
import type { DState } from "@/lib/demo/model";
import { discountFor } from "@/lib/demo/pricing";
import { forEachBookedLine } from "@/lib/demo/booked";
import { forEachPackageDay, round2, type RatedLine } from "@/lib/demo/rating";
import { read, write } from "@/lib/demo/run";
import { supplierBalance } from "@/lib/demo/supplier";
import { applyStopThreshold } from "@/lib/demo/billing";
import { usageDay } from "@/lib/demo/derive";
import { audit, authorize, requireRole, type Caller } from "@/lib/demo/session";
import { isPriced } from "@/lib/platform/coverage";
import { addDays, formatDate } from "@/lib/platform/dates";
import { money } from "@/lib/platform/money";
import { bucketOf, bucketsIn, type Period } from "@/lib/platform/period";
import type {
  ChargeBreakdown,
  ChargeLine,
  InvoiceDetail,
  InvoiceKind,
  InvoiceSummary,
  MarkupChange,
  PriceChange,
  PriceVersion,
  ProfitReport,
  ProfitRow,
  Simulation,
  TenantSettings,
} from "@/lib/platform/types";

const MB = 1048576;

const resellerName = (s: DState, id: string | null) => (id ? (s.resellers.find((r) => r.id === id)?.companyName ?? id) : "Direct sales");
const planName = (s: DState, id: string) => s.plans.find((p) => p.id === id)?.name ?? "";
const userName = (s: DState, id: string | null) => (id ? (s.users.find((u) => u.id === id)?.fullName ?? "System") : "System");

function profitRow(key: string, label: string, acc: { mb: number; revenue: number; cost: number }): ProfitRow {
  const profit = acc.revenue - acc.cost;
  return { key, label, mb: acc.mb, revenue: round2(acc.revenue), cost: round2(acc.cost), profit: round2(profit), marginPercent: acc.revenue > 0 ? (profit / acc.revenue) * 100 : 0 };
}

/** Statement months: the three full months before the demo's current month. */
function statementMonths(s: DState) {
  const out: string[] = [];
  const d = new Date(`${s.seededOn.slice(0, 7)}-01T00:00:00Z`);
  for (let i = 1; i <= 3; i++) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    out.push(m.toISOString().slice(0, 7));
  }
  return out;
}

function monthLabel(m: string) {
  return new Date(`${m}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function monthEnd(m: string) {
  const d = new Date(`${m}-01T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

/** Every document, numbered sequentially per type and year in issue order (issued documents never change). */
function allInvoices(s: DState): InvoiceSummary[] {
  const docs: Omit<InvoiceSummary, "number">[] = [];
  for (const m of statementMonths(s)) {
    for (const r of s.resellers) {
      const usage = s.ledger.filter((l) => l.walletId === `w-${r.id}` && (l.type === "usage_charge" || l.type === "usage_outstanding") && l.reference.slice(3, 10) === m).reduce((a, l) => a - l.amount, 0);
      if (usage <= 0 && !s.topups.some((t) => t.resellerId === r.id && t.status === "approved" && t.decidedAt?.slice(0, 7) === m)) continue;
      const issued = addDays(monthEnd(m), 1);
      docs.push({ id: `st-${r.id}-${m}`, kind: "statement", title: `Statement, ${monthLabel(m)}`, resellerId: r.id, resellerName: r.companyName, period: m, amount: money(usage), issuedAt: `${issued}T03:00:00.000Z` });
    }
  }
  for (const t of s.topups.filter((x) => x.status === "approved" && x.receiptNumber))
    docs.push({ id: `rc-${t.id}`, kind: "receipt", title: "Top-up receipt", resellerId: t.resellerId, resellerName: resellerName(s, t.resellerId), period: null, amount: money(t.amount), issuedAt: t.decidedAt! });
  for (const o of s.orders.filter((x) => x.resellerId === null && x.status === "completed" && x.retailAmount))
    docs.push({ id: `inv-${o.id}`, kind: "invoice", title: `Direct sale, ${planName(s, o.planId)}`, resellerId: null, resellerName: null, period: null, amount: money(o.retailAmount!), issuedAt: o.createdAt });
  docs.sort((a, b) => a.issuedAt.localeCompare(b.issuedAt) || a.id.localeCompare(b.id));
  const seq = new Map<string, number>();
  const prefix: Record<InvoiceKind, string> = { statement: "ST", receipt: "RC", invoice: "INV" };
  return docs
    .map((d) => {
      const year = d.issuedAt.slice(0, 4);
      const k = `${d.kind}-${year}`;
      seq.set(k, (seq.get(k) ?? 0) + 1);
      // receipts keep the number printed when the top-up was approved
      const receipt = d.kind === "receipt" ? s.topups.find((t) => `rc-${t.id}` === d.id)?.receiptNumber : null;
      return { ...d, number: receipt ?? `${prefix[d.kind]}-${year}-${String(seq.get(k)).padStart(4, "0")}` };
    })
    .reverse();
}

function chargeLine(s: DState, l: RatedLine, tenant: boolean, iccid: string): ChargeLine {
  const n = NETWORK_BY_ID.get(l.networkId)!;
  return {
    date: l.date,
    networkId: l.networkId,
    operator: n.operator,
    iso2: n.iso2,
    country: n.country,
    planName: planName(s, l.planId),
    iccid,
    mb: l.mb,
    costPerMb: tenant ? l.costPerMb : null,
    cost: tenant ? l.cost : null,
    // direct sales: the retail markup over Yesim cost (the house wallet itself pays cost)
    markupPercent: tenant ? l.markupPercent : null,
    discountPercent: tenant ? l.discountPercent : null,
    pricePerMb: l.pricePerMb,
    charge: l.amount,
    revenue: tenant ? l.revenue : null,
    profit: tenant ? l.revenue - l.cost : null,
    estimated: l.estimated,
    provisional: l.provisional?.basis ?? null,
    version: l.version,
  };
}

/** `planId`: a template's own discount for the reseller; `sponsor`: whose network prices (default SP05, or the template's). */
export type SimulateInput = { resellerId: string | "direct"; iso2?: string | null; networkId?: string | null; bytes: number; sponsor?: SponsorId | null; planId?: string | null };
export type ChargeQuery = { packageId: string; date?: string | null } | { walletId: string; date: string };

const SETTING_LABEL: Record<string, string> = {
  defaultMarkupPercent: "Default markup (%)",
  retailMarkupPercent: "Retail markup (%)",
  spreadWarningRatio: "Price spread warning (×)",
  creditStopThreshold: "Stop eSIMs at credit (€)",
  creditLowPercent: "Credit low at (% of last top-up)",
  creditCriticalPercent: "Credit critical at (% of last top-up)",
  lowStockThreshold: "Low stock warning (eSIMs)",
  supplierRunwayWarnDays: "Yesim balance runway warning (days)",
  supplierRunwayCriticalDays: "Yesim balance runway critical (days)",
  stockRunwayWarnDays: "Free eSIM runway warning (days)",
  stockRunwayCriticalDays: "Free eSIM runway critical (days)",
  unusualUsageMultiple: "Unusual usage on the dashboard (× template median)",
  watermark: "PDF watermark",
  taxWording: "Tax wording",
  priceListUpdateMethod: "Price list updates",
  templateWriteMethod: "Package templates are created",
};

export const demoFinance = {
  /** Pricing simulator (admin): a reseller (or direct), a country or network, an amount of data. */
  simulate: (input: SimulateInput) =>
    read((): Simulation => {
      const c = authorize("price_lists");
      if (!c.tenant) throw new ApiError(403, "FORBIDDEN");
      const direct = input.resellerId === "direct";
      const nets = CATALOGUE.networks.filter((n) => isPriced(n) && (input.networkId ? n.id === input.networkId : n.iso2 === input.iso2));
      const plan = input.planId ? c.s.plans.find((p) => p.id === input.planId) : undefined;
      const sponsor: SponsorId = plan?.sponsor ?? input.sponsor ?? "SP05";
      const mb = input.bytes / MB;
      return {
        buyer: direct ? "Direct sale (retail price)" : resellerName(c.s, input.resellerId),
        direct,
        bytes: input.bytes,
        lines: nets
          .map((n) => {
            const markup = direct ? c.s.settings.retailMarkupPercent : c.s.resellers.find((r) => r.id === input.resellerId)!.markupPercent;
            const discount = direct ? 0 : discountFor(c.s, input.resellerId, plan?.id ?? null);
            const perMb = sponsorCost(n, sponsor)!;
            const cost = mb * perMb;
            const beforeDiscount = cost * (1 + markup / 100);
            const price = beforeDiscount * (1 - discount / 100);
            return {
              networkId: n.id,
              operator: n.operator,
              iso2: n.iso2,
              country: n.country,
              mb,
              costPerMb: perMb,
              markupPercent: markup,
              discountPercent: discount,
              cost,
              beforeDiscount,
              discountAmount: beforeDiscount - price,
              price,
              profit: price - cost,
              marginPercent: price > 0 ? ((price - cost) / price) * 100 : 0,
            };
          })
          .sort((a, b) => a.price - b.price),
      };
    }),

  /** "How was this charged?" for one plan (optionally one day), or one wallet's usage charge on a day. */
  getChargeBreakdown: (q: ChargeQuery) =>
    read((): ChargeBreakdown => {
      const c = authorize(["usage", "esims", "transactions", "invoices"]);
      const tenant = c.tenant;
      const lines: ChargeLine[] = [];
      let total = 0;
      let title = "";
      let subtitle = "";
      let direct = false;
      if ("packageId" in q) {
        const p = c.s.packages.find((x) => x.id === q.packageId);
        const e = p ? c.s.esims.find((x) => x.id === p.esimId) : null;
        if (!p || !e || (!tenant && e.resellerId !== c.resellerId)) throw new ApiError(404, "NOT_FOUND");
        direct = e.resellerId === null;
        forEachPackageDay(
          c.s,
          (_p, _d, ls, charge) => {
            total += charge;
            ls.forEach((l) => lines.push(chargeLine(c.s, l, tenant, e.iccid)));
          },
          { packages: (x) => x.id === p.id, from: q.date ?? undefined, to: q.date ?? undefined },
        );
        title = q.date ? `${p.name} on ${formatDate(`${q.date}T12:00:00Z`)}` : `${p.name}: all charges`;
        subtitle = `eSIM ${e.iccid} · ${resellerName(c.s, e.resellerId)}`;
      } else {
        const w = c.s.wallets.find((x) => x.id === q.walletId);
        if (!w || (!tenant && w.resellerId !== c.resellerId)) throw new ApiError(404, "NOT_FOUND");
        direct = w.resellerId === null;
        const iccid = new Map(c.s.esims.map((e) => [e.id, e.iccid]));
        forEachPackageDay(
          c.s,
          (p, _d, ls, charge) => {
            total += charge;
            ls.forEach((l) => lines.push(chargeLine(c.s, l, tenant, iccid.get(p.esimId) ?? "")));
          },
          { packages: (_p, owner) => owner === w.resellerId, from: q.date, to: q.date },
        );
        title = `Usage charges on ${formatDate(`${q.date}T12:00:00Z`)}`;
        subtitle = `${resellerName(c.s, w.resellerId)} · ${lines.length} network line${lines.length === 1 ? "" : "s"}`;
      }
      lines.sort((a, b) => b.date.localeCompare(a.date) || b.charge - a.charge);
      return {
        title,
        subtitle,
        lines,
        total: round2(total),
        totalCost: tenant ? lines.reduce((a, l) => a + (l.cost ?? 0), 0) : null,
        totalRevenue: tenant ? lines.reduce((a, l) => a + (l.revenue ?? 0), 0) : null,
        totalProfit: tenant ? lines.reduce((a, l) => a + (l.profit ?? 0), 0) : null,
        direct,
        estimated: lines.some((l) => l.estimated),
        viewer: tenant ? "tenant" : "reseller",
      };
    }),

  /** Profit and costs (spec 8.23): revenue, Yesim cost, profit, waterfall, breakdowns, reconciliation. */
  getProfitReport: (period: Pick<Period, "from" | "to" | "granularity">, opts: { resellerId?: string | null } = {}) =>
    read((): ProfitReport => {
      const c = authorize("profit_reports");
      const s = c.s;
      const buckets = bucketsIn(period);
      const series = new Map(buckets.map((b) => [b, { revenue: 0, cost: 0 }]));
      const acc = () => ({ mb: 0, revenue: 0, cost: 0 });
      const byR = new Map<string, ReturnType<typeof acc>>();
      const byC = new Map<string, ReturnType<typeof acc>>();
      const byN = new Map<string, ReturnType<typeof acc>>();
      const byP = new Map<string, ReturnType<typeof acc>>();
      const add = (m: Map<string, ReturnType<typeof acc>>, k: string, mb: number, rev: number, cost: number) => {
        const a = m.get(k) ?? acc();
        a.mb += mb;
        a.revenue += rev;
        a.cost += cost;
        m.set(k, a);
      };
      const w = { cost: 0, markup: 0, discount: 0 };
      let revenue = 0;
      let cost = 0;
      let mbTotal = 0;
      let est = 0;
      // the same booked lines as the dashboard (lib/demo/booked): revenue per package-day, split over its network lines
      forEachBookedLine(
        s,
        (l, p, owner) => {
          revenue += l.booked;
          cost += l.cost;
          mbTotal += l.mb;
          if (l.estimated) est += l.booked;
          w.cost += l.cost;
          w.markup += l.markupAmount;
          const sl = series.get(bucketOf(l.date, period.granularity));
          if (sl) {
            sl.revenue += l.booked;
            sl.cost += l.cost;
          }
          add(byR, owner ?? "direct", l.mb, l.booked, l.cost);
          add(byP, p.planId, l.mb, l.booked, l.cost);
          add(byC, l.iso2, l.mb, l.booked, l.cost);
          add(byN, l.networkId, l.mb, l.booked, l.cost);
        },
        { resellerId: opts.resellerId ?? null, from: period.from, to: period.to },
      );
      // the waterfall closes exactly: discount = Yesim cost + markup − revenue (revenue is cent-rounded per day)
      w.discount = w.cost + w.markup - revenue;
      const rows = (m: Map<string, ReturnType<typeof acc>>, label: (k: string) => string) =>
        [...m.entries()].map(([k, a]) => profitRow(k, label(k), a)).sort((a, b) => b.revenue - a.revenue);

      // reconciliation: all usage to date, not just the period
      const bal = supplierBalance(s);
      return {
        totals: { revenue: round2(revenue), cost: round2(cost), profit: round2(round2(revenue) - round2(cost)), marginPercent: revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0, mb: mbTotal, estimatedRevenue: round2(est) },
        series: buckets.map((b) => {
          const x = series.get(b)!;
          return { bucket: b, revenue: round2(x.revenue), cost: round2(x.cost), profit: round2(x.revenue - x.cost) };
        }),
        // shown amounts close exactly: discount = cost + markup − revenue, after rounding each
        waterfall: { cost: round2(w.cost), markup: round2(w.markup), discount: round2(round2(w.cost) + round2(w.markup) - round2(revenue)), revenue: round2(revenue), profit: round2(round2(revenue) - round2(w.cost)) },
        byReseller: rows(byR, (k) => (k === "direct" ? "Direct sales" : resellerName(s, k))),
        byCountry: rows(byC, (k) => CATALOGUE.networks.find((n) => n.iso2 === k)?.country ?? k),
        byNetwork: rows(byN, (k) => {
          const n = NETWORK_BY_ID.get(k)!;
          return `${n.operator} (${n.country})`;
        }),
        byPlan: rows(byP, (k) => planName(s, k)),
        reconciliation: {
          ...bal,
          depositsList: s.supplier.deposits.map((d) => ({ date: d.date, amount: d.amount, reference: d.reference })),
        },
      };
    }),

  // ---------------------------------------------------------- price history
  listPriceVersions: () =>
    read((): PriceVersion[] => {
      const c = authorize("price_lists");
      if (!c.tenant) throw new ApiError(403, "FORBIDDEN");
      const last = c.s.priceVersions[c.s.priceVersions.length - 1]!.version;
      return [...c.s.priceVersions].reverse().map((v) => ({
        version: v.version,
        effectiveFrom: v.effectiveFrom,
        syncedAt: v.syncedAt,
        changes: v.changes.length,
        rises: v.changes.filter((x) => x.newCost > x.oldCost).length,
        falls: v.changes.filter((x) => x.newCost < x.oldCost).length,
        current: v.version === last,
      }));
    }),
  /** What changed in a version, and what it did to each reseller's price per GB (today's markups and discounts). */
  getPriceChanges: (version: number) =>
    read((): PriceChange[] => {
      const c = authorize("price_lists");
      if (!c.tenant) throw new ApiError(403, "FORBIDDEN");
      const v = c.s.priceVersions.find((x) => x.version === version);
      if (!v) throw new ApiError(404, "NOT_FOUND");
      const active = c.s.resellers.filter((r) => r.status === "active");
      return v.changes
        .map((ch) => {
          const n = NETWORK_BY_ID.get(ch.networkId)!;
          return {
            networkId: n.id,
            operator: n.operator,
            iso2: n.iso2,
            country: n.country,
            oldCost: ch.oldCost,
            newCost: ch.newCost,
            deltaPercent: ((ch.newCost - ch.oldCost) / ch.oldCost) * 100,
            impact: active.map((r) => {
              const f = (1 + r.markupPercent / 100) * (1 - discountFor(c.s, r.id, null) / 100) * 1024;
              return { resellerId: r.id, resellerName: r.companyName, oldPerGb: ch.oldCost * f, newPerGb: ch.newCost * f };
            }),
          };
        })
        .sort((a, b) => b.deltaPercent - a.deltaPercent);
    }),
  listMarkupHistory: (resellerId?: string | null) =>
    read((): MarkupChange[] => {
      const c = authorize("resellers");
      if (!c.tenant) throw new ApiError(403, "FORBIDDEN");
      return c.s.markupHistory
        .filter((m) => m.resellerId !== "house" && (!resellerId || m.resellerId === resellerId))
        .map((m) => ({
          id: m.id,
          resellerId: m.resellerId,
          resellerName: resellerName(c.s, m.resellerId),
          effectiveAt: m.effectiveAt,
          markupPercent: m.markupPercent,
          previousPercent: m.previousPercent,
          changedAt: m.changedAt,
          changedBy: userName(c.s, m.changedBy),
          reason: m.reason,
        }))
        .sort((a, b) => b.changedAt.localeCompare(a.changedAt));
    }),

  // -------------------------------------------------- invoices and statements
  listInvoices: (filters: { kind?: InvoiceKind | null; resellerId?: string | null } = {}) =>
    read((): InvoiceSummary[] => {
      const c = authorize(["invoices", "resellers"]);
      return allInvoices(c.s).filter(
        (d) => (c.tenant ? !filters.resellerId || (filters.resellerId === "direct" ? d.resellerId === null : d.resellerId === filters.resellerId) : d.resellerId === c.resellerId) && (!filters.kind || d.kind === filters.kind),
      );
    }),
  getInvoice: (id: string) =>
    read((): InvoiceDetail => {
      const c = authorize(["invoices", "resellers"]);
      const d = allInvoices(c.s).find((x) => x.id === id);
      if (!d || (!c.tenant && d.resellerId !== c.resellerId)) throw new ApiError(404, "NOT_FOUND");
      const base = { ...d, usage: [], topups: [], totals: { opening: 0, usage: 0, topups: 0, other: 0, closing: 0, outstanding: 0 }, taxWording: c.s.settings.taxWording, watermark: c.s.settings.watermark[d.kind], lines: [] as { label: string; amount: number }[] };
      if (d.kind === "statement" && d.resellerId && d.period) {
        const from = `${d.period}-01`;
        const to = monthEnd(d.period);
        // usage per plan per day: the same package-day charges the ledger was built from
        const byPlanDay = new Map<string, { date: string; planName: string; mb: number; amount: number; estimated: boolean }>();
        forEachPackageDay(
          c.s,
          (p, date, lines, charge) => {
            const k = `${date}|${p.name}`;
            const row = byPlanDay.get(k) ?? { date, planName: p.name, mb: 0, amount: 0, estimated: false };
            row.mb += lines.reduce((a, l) => a + l.mb, 0);
            row.amount = round2(row.amount + charge);
            row.estimated ||= lines[0]!.estimated;
            byPlanDay.set(k, row);
          },
          { packages: (_p, owner) => owner === d.resellerId, from, to },
        );
        const usage = [...byPlanDay.values()].sort((a, b) => a.date.localeCompare(b.date) || a.planName.localeCompare(b.planName));
        const topups = c.s.topups
          .filter((t) => t.resellerId === d.resellerId && t.status === "approved" && t.decidedAt && t.decidedAt.slice(0, 10) >= from && t.decidedAt.slice(0, 10) <= to)
          .map((t) => ({ date: t.decidedAt!.slice(0, 10), reference: t.receiptNumber ?? t.paymentReference, amount: t.amount }));
        // credit from the wallet ledger; outstanding usage (after a stop) is owed, not taken from the credit
        const ledgerDay = (l: DState["ledger"][number]) => usageDay(l);
        const rows = c.s.ledger.filter((l) => l.walletId === `w-${d.resellerId}`);
        const moves = rows.filter((l) => l.type !== "usage_outstanding");
        const opening = round2(moves.filter((l) => ledgerDay(l) < from).at(-1)?.balanceAfter ?? 0);
        const closing = round2(moves.filter((l) => ledgerDay(l) <= to).at(-1)?.balanceAfter ?? 0);
        const outstanding = round2(-rows.filter((l) => l.type === "usage_outstanding" && ledgerDay(l) >= from && ledgerDay(l) <= to).reduce((a, l) => a + l.amount, 0));
        const totals = { usage: round2(usage.reduce((a, u) => a + u.amount, 0)), topups: round2(topups.reduce((a, t) => a + t.amount, 0)), outstanding };
        // anything else that moved the credit (adjustments, recovered outstanding amounts)
        const other = round2(closing - opening - totals.topups + totals.usage - totals.outstanding);
        return { ...base, usage, topups, totals: { ...totals, opening, other, closing } };
      }
      if (d.kind === "receipt") return { ...base, lines: [{ label: "Wallet top-up (bank transfer)", amount: Number(d.amount) }] };
      return { ...base, lines: [{ label: d.title.replace("Direct sale, ", "eSIM with "), amount: Number(d.amount) }] };
    }),

  // ---------------------------------------------------------------- settings
  getSettings: () =>
    read((): TenantSettings => {
      const c = authorize("settings");
      return settingsView(c);
    }),
  updateSettings: (input: Partial<Omit<TenantSettings, "timeZone" | "currency" | "mfaRequired">>) =>
    write((): TenantSettings => {
      const c = authorize("settings", "manage");
      requireRole(c, "admin");
      const st = c.s.settings;
      const changed: string[] = [];
      // Low and Critical % live in the credit notification rules (one place for both screens)
      const { creditLowPercent, creditCriticalPercent, ...rest } = input;
      const rules = c.s.creditNotify.rules;
      const pctBefore = { creditLowPercent: rules.low.percent ?? 0, creditCriticalPercent: rules.critical.percent ?? 0 };
      if (creditLowPercent !== undefined || creditCriticalPercent !== undefined) {
        const low = creditLowPercent ?? rules.low.percent ?? 0;
        const critical = creditCriticalPercent ?? rules.critical.percent ?? 0;
        if (!(critical > 0 && critical < low && low <= 100)) throw new ApiError(400, "CREDIT_THRESHOLDS", "Critical must be above 0% and below Low; Low can be at most 100%.");
      }
      input = rest;
      const after = { ...st, ...input };
      if (after.supplierRunwayCriticalDays >= after.supplierRunwayWarnDays || after.stockRunwayCriticalDays >= after.stockRunwayWarnDays)
        throw new ApiError(400, "RUNWAY_THRESHOLDS", "The critical number of days must be below the warning.");
      if (!(after.unusualUsageMultiple >= 1.5 && after.unusualUsageMultiple <= 20))
        throw new ApiError(400, "UNUSUAL_MULTIPLE", "Unusual usage must be between 1.5 and 20 times the template's median.");
      if (!(after.creditStopThreshold >= 0)) throw new ApiError(400, "CREDIT_THRESHOLDS", "The stop threshold can't be below €0.");
      // a new retail markup applies to usage from the moment it's saved; the history keeps the earlier rate
      if (input.retailMarkupPercent !== undefined && input.retailMarkupPercent !== st.retailMarkupPercent)
        c.s.markupHistory.push({
          id: `mh${++c.s.seq}`,
          resellerId: "house",
          effectiveAt: new Date().toISOString(),
          markupPercent: input.retailMarkupPercent,
          previousPercent: st.retailMarkupPercent,
          changedAt: new Date().toISOString(),
          changedBy: c.u.id,
          reason: "Retail markup changed in settings",
        });
      const diff: { field: string; before: string; after: string }[] = [];
      const show = (x: unknown) => (typeof x === "object" ? Object.entries(x as object).map(([k, on]) => `${k} ${on ? "on" : "off"}`).join(", ") : String(x));
      for (const [k, v] of Object.entries(input)) {
        if (v === undefined) continue;
        const key = k as keyof typeof st;
        if (JSON.stringify(st[key]) !== JSON.stringify(v)) {
          changed.push(k);
          diff.push({ field: SETTING_LABEL[k] ?? k, before: show(st[key]), after: show(v) });
        }
        (st as Record<string, unknown>)[key] = v;
      }
      for (const [k, v, rule] of [["creditLowPercent", creditLowPercent, rules.low], ["creditCriticalPercent", creditCriticalPercent, rules.critical]] as const) {
        if (v === undefined || v === pctBefore[k]) continue;
        changed.push(k);
        diff.push({ field: SETTING_LABEL[k] ?? k, before: String(pctBefore[k]), after: String(v) });
        rule.percent = v;
      }
      if (changed.length) audit(c, "settings.updated", "settings", "tenant", `Settings changed: ${changed.join(", ")}`, null, diff);
      // a new stop threshold stops (or resumes) wallets at once; new percentages re-check the credit alerts
      if (changed.some((k) => k.startsWith("credit"))) applyStopThreshold(c.s, c.u.id);
      return settingsView(c);
    }),
};

function settingsView(c: Caller): TenantSettings {
  const st = c.s.settings;
  return {
    timeZone: "Asia/Colombo",
    currency: "EUR",
    defaultMarkupPercent: st.defaultMarkupPercent,
    retailMarkupPercent: st.retailMarkupPercent,
    spreadWarningRatio: st.spreadWarningRatio,
    creditStopThreshold: st.creditStopThreshold,
    creditLowPercent: c.s.creditNotify.rules.low.percent ?? 0,
    creditCriticalPercent: c.s.creditNotify.rules.critical.percent ?? 0,
    lowStockThreshold: st.lowStockThreshold,
    supplierRunwayWarnDays: st.supplierRunwayWarnDays,
    supplierRunwayCriticalDays: st.supplierRunwayCriticalDays,
    stockRunwayWarnDays: st.stockRunwayWarnDays,
    stockRunwayCriticalDays: st.stockRunwayCriticalDays,
    unusualUsageMultiple: st.unusualUsageMultiple,
    watermark: { ...st.watermark },
    taxWording: st.taxWording,
    priceListUpdateMethod: st.priceListUpdateMethod,
    templateWriteMethod: st.templateWriteMethod,
    mfaRequired: true,
  };
}

export type FinanceApi = typeof demoFinance;
