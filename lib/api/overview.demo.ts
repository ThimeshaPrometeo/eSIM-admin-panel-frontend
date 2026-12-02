/**
 * The dashboard overview (spec 8.1, redesign 2026-11): revenue, Yesim cost,
 * profit and what needs attention, in the viewer's scope.
 *
 * Every money figure comes from the booked usage lines (lib/demo/booked), the
 * same formula as Profit and costs, statements and wallets, so the totals
 * agree to the cent. Resellers and assistants get their own scope at their
 * price (what their wallet paid); Yesim cost, markup and profit are never
 * computed into their answer.
 */
import { forEachBookedLine, type BookedFilter } from "@/lib/demo/booked";
import { CATALOGUE, NETWORK_BY_ID } from "@/lib/demo/catalogue";
import { creditInfo, creditStatus, esimName, lastSeen, planState, walletOfReseller, walletSummary } from "@/lib/demo/derive";
import type { DEsim, DState } from "@/lib/demo/model";
import { forEachPackageDay, packageNetworks, round2 } from "@/lib/demo/rating";
import { read } from "@/lib/demo/run";
import { authorize, type Caller } from "@/lib/demo/session";
import { supplierBalance } from "@/lib/demo/supplier";
import { addDays, dateInZone, daysBetween } from "@/lib/platform/dates";
import { can } from "@/lib/platform/permissions";
import { bucketOf, bucketsIn } from "@/lib/platform/period";
import { DEFAULT_UNUSUAL_MULTIPLE, rankTop, topEsimStatus, unusualUsage } from "@/lib/platform/top-esims";
import type { AttentionItem, LiveEvent, Overview, OverviewOptions, OverviewQuery, ResellerOverview, RunwayLevel, TenantOverview, TenantTopEsim, ResellerTopEsim, TopEsimBase, TopEsims } from "@/lib/platform/types";

const MB = 1048576;
/**
 * The Yesim runway uses the average cost of the last 7 final days: today and
 * yesterday are only estimated (provisional prices) and today is a part day.
 */
const PACE_DAYS = 7;
/** Free-stock days use the same pace as the Inventory page: eSIMs sold in the last 30 days ÷ 30. */
const STOCK_PACE_DAYS = 30;

const COUNTRY_NAME = new Map(CATALOGUE.networks.map((n) => [n.iso2, n.country]));
const countryName = (iso2: string) => COUNTRY_NAME.get(iso2) ?? iso2;

export function runwayLevel(days: number | null, warn: number, critical: number): RunwayLevel {
  if (days === null) return "ok";
  return days < critical ? "critical" : days < warn ? "warning" : "ok";
}

const margin = (revenue: number, cost: number) => (revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0);
const trend = (value: number, previous: number | null) => ({ value, previous });

type Acc = { mb: number; revenue: number; cost: number; charged: number; esims: Set<string>; estimated: boolean };
const acc = (): Acc => ({ mb: 0, revenue: 0, cost: 0, charged: 0, esims: new Set(), estimated: false });
type Line = { mb: number; booked: number; cost: number; charged: number; esimId: string; estimated: boolean };
function add(a: Acc, l: Line) {
  a.mb += l.mb;
  a.revenue += l.booked;
  a.cost += l.cost;
  a.charged += l.charged;
  a.esims.add(l.esimId);
  if (l.estimated) a.estimated = true;
}
function bump<K>(m: Map<K, Acc>, k: K, l: Line) {
  const a = m.get(k) ?? acc();
  add(a, l);
  m.set(k, a);
}

/** One pass over the current and previous periods. */
function collect(s: DState, q: OverviewQuery, filter: BookedFilter) {
  const len = daysBetween(q.from, q.to) + 1;
  const prevFrom = addDays(q.from, -len);
  const buckets = bucketsIn(q);
  const prevBuckets = bucketsIn({ from: prevFrom, to: addDays(q.from, -1), granularity: q.granularity });
  const cur = acc();
  const est = acc();
  const prev = acc();
  const series = new Map(buckets.map((b) => [b, { ...acc(), estimated: false }]));
  const prevSeries = new Map(prevBuckets.map((b) => [b, acc()]));
  const byCountry = new Map<string, Acc>();
  const byNetwork = new Map<string, Acc>();
  const byOwner = new Map<string, Acc>();
  const byOwnerPrev = new Map<string, Acc>();
  const byPlan = new Map<string, Acc>();
  const byCustomer = new Map<string, Acc>();
  const byEsim = new Map<string, Acc>();
  /** Data per eSIM per template ("esimId|planId"): the Unusual badge and each eSIM's main template. */
  const byEsimPlan = new Map<string, number>();
  const customerOf = new Map(s.esims.map((e) => [e.id, e.customerId]));

  forEachBookedLine(
    s,
    (l, p, owner) => {
      const ownerKey = owner ?? "direct";
      if (l.date < q.from) {
        add(prev, l);
        const pb = prevSeries.get(bucketOf(l.date, q.granularity));
        if (pb) add(pb, l);
        bump(byOwnerPrev, ownerKey, l);
        return;
      }
      add(cur, l);
      if (l.estimated) add(est, l);
      const slot = series.get(bucketOf(l.date, q.granularity))!;
      add(slot, l);
      if (l.estimated) slot.estimated = true;
      bump(byCountry, l.iso2, l);
      bump(byNetwork, l.networkId, l);
      bump(byOwner, ownerKey, l);
      bump(byPlan, p.planId, l);
      bump(byEsim, l.esimId, l);
      const ep = `${l.esimId}|${p.planId}`;
      byEsimPlan.set(ep, (byEsimPlan.get(ep) ?? 0) + l.mb);
      const cust = customerOf.get(l.esimId);
      if (cust) bump(byCustomer, cust, l);
    },
    { ...filter, from: prevFrom, to: q.to },
  );
  // previous buckets line up with the current ones by position
  const prevByIndex = prevBuckets.map((b) => prevSeries.get(b)!);
  return { cur, est, prev, buckets, series, prevByIndex, byCountry, byNetwork, byOwner, byOwnerPrev, byPlan, byCustomer, byEsim, byEsimPlan };
}

/**
 * Top eSIMs (spec 8.1, 2026-12): the period's top 10 by data and by money in
 * the scope and filters, each with its main template, last network, status
 * and the "Unusual" badge (more than the Settings multiple × the median of
 * eSIMs on the same template). `row` adds the viewer's money fields: admin/staff
 * get the reseller, Yesim cost, revenue and profit; resellers their spend only.
 */
function topEsims<R extends TopEsimBase>(s: DState, d: ReturnType<typeof collect>, row: (base: TopEsimBase, a: Acc, e: DEsim) => R, money: (r: R) => number | null): TopEsims<R> {
  const multiple = s.settings.unusualUsageMultiple ?? DEFAULT_UNUSUAL_MULTIPLE;
  const perPlan = [...d.byEsimPlan].map(([k, mb]) => {
    const [esimId, planId] = k.split("|") as [string, string];
    return { esimId, planId, bytes: mb * MB };
  });
  const unusual = unusualUsage(perPlan, multiple);
  const mainPlan = new Map<string, { planId: string; bytes: number }>();
  for (const r of perPlan) {
    const m = mainPlan.get(r.esimId);
    if (!m || r.bytes > m.bytes) mainPlan.set(r.esimId, r);
  }
  const planName = (id: string) => s.plans.find((p) => p.id === id)?.name ?? id;
  const esimById = new Map(s.esims.map((e) => [e.id, e]));
  const rows: R[] = [];
  for (const [esimId, a] of d.byEsim) {
    const e = esimById.get(esimId);
    if (!e) continue;
    const name = esimName(s, e);
    const planId = mainPlan.get(esimId)?.planId ?? "";
    const u = unusual.get(esimId);
    const base: TopEsimBase = {
      esimId,
      name,
      iccidLast4: name.startsWith("eSIM ") ? null : e.iccid.slice(-4),
      planId,
      templateName: planName(planId),
      lastSeen: lastSeen(s, e),
      bytes: a.mb * MB,
      estimated: a.estimated,
      // filled in below for the ranked rows only
      status: "inactive",
      unusual: u ? { times: u.times, medianBytes: u.medianBytes, peers: u.peers, templateName: planName(u.planId) } : null,
    };
    rows.push(row(base, a, e));
  }
  const byData = rankTop(rows, (r) => r.bytes);
  const byMoney = rows.some((r) => money(r) !== null) ? rankTop(rows, (r) => money(r) ?? 0) : [];
  for (const r of new Set([...byData, ...byMoney])) {
    const states = s.packages.filter((p) => p.esimId === r.esimId).map((p) => planState(s, p));
    r.status = topEsimStatus(esimById.get(r.esimId)!.status, states);
  }
  return { byData, byMoney, unusualMultiple: multiple };
}

/** Orders sold in the period (completed), per plan. */
function soldPerPlan(s: DState, q: OverviewQuery, scope: string | null | undefined) {
  const sold = new Map<string, number>();
  for (const o of s.orders) {
    if (o.status !== "completed") continue;
    if (scope !== undefined && scope !== null && (scope === "direct" ? o.resellerId !== null : o.resellerId !== scope)) continue;
    if (q.planId && o.planId !== q.planId) continue;
    const d = dateInZone(new Date(o.createdAt));
    if (d < q.from || d > q.to) continue;
    sold.set(o.planId, (sold.get(o.planId) ?? 0) + 1);
  }
  return sold;
}

/** Filter choices: countries, networks and plans of every package in scope. */
function filterOptions(s: DState, scope: string | null | undefined): OverviewOptions {
  const nets = new Set<string>();
  const plans = new Set<string>();
  const owner = new Map(s.esims.map((e) => [e.id, e.resellerId]));
  for (const p of s.packages) {
    const o = owner.get(p.esimId) ?? null;
    if (scope && (scope === "direct" ? o !== null : o !== scope)) continue;
    if (!s.usage[p.id]) continue;
    for (const n of packageNetworks(p)) nets.add(n);
    plans.add(p.planId);
  }
  const networks = [...nets].map((id) => NETWORK_BY_ID.get(id)!).filter(Boolean);
  return {
    countries: [...new Set(networks.map((n) => n.iso2))].map((iso2) => ({ iso2, name: countryName(iso2) })).sort((a, b) => a.name.localeCompare(b.name)),
    networks: networks.map((n) => ({ id: n.id, label: `${n.operator} (${n.country})` })).sort((a, b) => a.label.localeCompare(b.label)),
    plans: [...plans].map((id) => ({ id, name: s.plans.find((p) => p.id === id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * The globe's signal countries: the top countries by data this month (month to
 * date) in scope, most used first. Independent of the dashboard's period and
 * filters; early in a month (too few countries yet) it uses the last 30 days.
 */
function signalCountries(s: DState, scope: string | null | undefined, limit = 12): string[] {
  const today = s.seededOn;
  const top = (from: string) => {
    const mb = new Map<string, number>();
    forEachBookedLine(s, (l) => mb.set(l.iso2, (mb.get(l.iso2) ?? 0) + l.mb), { from, to: today, resellerId: scope ?? null });
    return [...mb.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c]) => c);
  };
  const month = top(`${today.slice(0, 7)}-01`);
  return month.length >= 6 ? month : top(addDays(today, -29));
}

/** Recent sales and eSIM activity in scope, newest first (the live feed). */
function liveEvents(s: DState, scope: string | null | undefined, tenant: boolean, limit = 8): LiveEvent[] {
  const ownerOk = (o: string | null) => !scope || (scope === "direct" ? o === null : o === scope);
  const pkg = new Map(s.packages.map((p) => [p.id, p]));
  const plan = new Map(s.plans.map((p) => [p.id, p.name]));
  const reseller = new Map(s.resellers.map((r) => [r.id, r.companyName]));
  const now = Date.now();
  const events: LiveEvent[] = [];
  for (const o of s.orders) {
    if (o.status !== "completed" || !ownerOk(o.resellerId) || !o.packageId) continue;
    if (Date.parse(o.createdAt) > now) continue;
    const net = NETWORK_BY_ID.get(pkg.get(o.packageId)?.networkId ?? "");
    if (!net) continue;
    const who = tenant ? ` · ${o.resellerId ? (reseller.get(o.resellerId) ?? "Reseller") : "Direct sale"}` : "";
    // "3GB Italy" in Italy reads "3GB package sold"; "ENIGMA_PLAN" in Spain stays "ENIGMA_PLAN sold"
    const name = plan.get(o.planId) ?? "Plan";
    const what = name.endsWith(` ${net.country}`) ? `${name.slice(0, -net.country.length - 1)} package` : name.startsWith(`${net.country} `) ? `${name.slice(net.country.length + 1)} package` : name;
    events.push({ id: `o-${o.id}`, at: o.createdAt, iso2: net.iso2, country: net.country, kind: "sale", text: `${what} sold${who}` });
  }
  for (const e of s.esims) {
    if (!e.lastActivityAt || !ownerOk(e.resellerId) || Date.parse(e.lastActivityAt) > now) continue;
    const running = s.packages.find((p) => p.esimId === e.id && p.state === "active");
    const net = running ? NETWORK_BY_ID.get(running.networkId) : undefined;
    if (!net) continue;
    events.push({ id: `u-${e.id}`, at: e.lastActivityAt, iso2: net.iso2, country: net.country, kind: "in_use", text: `eSIM using data on ${net.operator.replace(new RegExp(`\\s*${net.country}.*$`), "") || net.operator}` });
  }
  // the newest events, plus the two newest sales so the feed always shows selling too
  events.sort((a, b) => b.at.localeCompare(a.at));
  const keep = new Set([...events.slice(0, limit - 2), ...events.filter((e) => e.kind === "sale").slice(0, 2)]);
  return events.filter((e) => keep.has(e));
}

function tenantOverview(c: Caller, q: OverviewQuery): TenantOverview {
  const s = c.s;
  const money = can(c.me.permissions, "profit_reports");
  const scope = q.resellerId ?? null;
  const filter: BookedFilter = { resellerId: scope, planId: q.planId, iso2: q.iso2, networkId: q.networkId };
  const d = collect(s, q, filter);
  const m = (n: number) => (money ? round2(n) : 0);
  const cmp = <T,>(v: T) => (q.compare ? v : null);

  // ---- runway: the whole account at the pace of the last 7 full days
  const today = s.seededOn;
  const paceFrom = addDays(today, -(PACE_DAYS + 1));
  const paceTo = addDays(today, -2);
  let paceCost = 0;
  // final lines only (a late report's day stays estimated, at a provisional price)
  let paceDays = new Set<string>();
  forEachPackageDay(s, (_p, d, lines) => lines.forEach((l) => {
    if (l.estimated) return;
    paceCost += l.cost;
    paceDays.add(d);
  }), { from: paceFrom, to: paceTo });
  paceDays = paceDays.size ? paceDays : new Set([paceTo]);
  const avgDailyCost = paceCost / Math.max(1, paceDays.size);
  const balance = supplierBalance(s).reported;
  const runwayDays = avgDailyCost > 0 ? balance / avgDailyCost : null;
  const st = s.settings;
  const stockFrom = addDays(today, -STOCK_PACE_DAYS);
  const sales = s.esims.filter((e) => dateInZone(new Date(e.createdAt)) > stockFrom).length;
  const avgDailySales = sales / STOCK_PACE_DAYS;
  const daysLeft = avgDailySales > 0 ? st.freeStock / avgDailySales : null;
  const supplierLevel = runwayLevel(runwayDays, st.supplierRunwayWarnDays, st.supplierRunwayCriticalDays);
  const stockLevel = runwayLevel(daysLeft, st.stockRunwayWarnDays, st.stockRunwayCriticalDays);

  // ---- what needs attention
  const inScope = (resellerId: string | null) => !scope || (scope === "direct" ? resellerId === null : resellerId === scope);
  const activeAlerts = (type: string) => s.alerts.filter((a) => a.type === type && a.status !== "resolved" && inScope(a.resellerId)).length;
  const lateDays = Object.entries(s.lateDays)
    .filter(([k]) => inScope(k === "house" ? null : k))
    .reduce((a, [, days]) => a + days.length, 0);
  const attention: AttentionItem[] = [
    { key: "topups" as const, label: "Top-up requests to approve", count: s.topups.filter((t) => t.status === "pending" && inScope(t.resellerId)).length, href: "/esim/topup-requests", tone: "warning" as const },
    {
      key: "credit_stopped" as const,
      label: "Resellers stopped: no credit",
      count: s.resellers.filter((r) => r.status === "active" && inScope(r.id) && creditStatus(s, walletOfReseller(s, r.id)) === "stopped").length,
      href: "/esim/resellers?tab=credit&status=stopped",
      tone: "danger" as const,
      detail: "eSIMs stopped, sales blocked",
    },
    {
      key: "credit_low" as const,
      label: "Resellers with low credit",
      count: s.resellers.filter((r) => r.status === "active" && inScope(r.id) && ["low", "critical"].includes(creditStatus(s, walletOfReseller(s, r.id)))).length,
      href: "/esim/resellers?tab=credit",
      tone: "warning" as const,
    },
    { key: "orders_checking" as const, label: "Orders being verified", count: s.orders.filter((o) => o.status === "needs_check" && inScope(o.resellerId)).length, href: "/esim/orders?status=needs_check", tone: "info" as const },
    {
      key: "low_stock" as const,
      label: "Free eSIMs running low",
      count: stockLevel !== "ok" || st.freeStock < st.lowStockThreshold ? st.freeStock : 0,
      href: "/esim/inventory",
      tone: stockLevel === "critical" || st.freeStock < st.lowStockThreshold ? ("danger" as const) : ("warning" as const),
      detail: daysLeft !== null ? `about ${Math.floor(daysLeft)} days left` : undefined,
    },
    {
      key: "low_runway" as const,
      label: "Yesim balance running low",
      count: money && supplierLevel !== "ok" && runwayDays !== null ? Math.floor(runwayDays) : 0,
      href: "/esim/yesim",
      tone: supplierLevel === "critical" ? ("danger" as const) : ("warning" as const),
      detail: "days left at current spend",
    },
    { key: "unpriced_usage" as const, label: "Usage on networks with no price", count: activeAlerts("unpriced_network_usage"), href: "/esim/alerts?type=unpriced_network_usage", tone: "danger" as const },
    { key: "late_reports" as const, label: "Late usage reports", count: lateDays, href: "/esim/alerts?type=usage_rating_late", tone: "info" as const },
  ].filter((a) => a.count > 0);

  // ---- breakdowns
  const resellers = money
    ? [...s.resellers.map((r) => r.id), "direct"]
        .map((id) => {
          const a = d.byOwner.get(id) ?? acc();
          const pa = d.byOwnerPrev.get(id);
          const w = walletSummary(s, walletOfReseller(s, id === "direct" ? null : id));
          return {
            id,
            name: id === "direct" ? "Direct sales" : (s.resellers.find((r) => r.id === id)?.companyName ?? id),
            revenue: round2(a.revenue),
            profit: round2(round2(a.revenue) - round2(a.cost)),
            marginPercent: margin(a.revenue, a.cost),
            trend: q.compare && pa && pa.revenue > 0 ? (a.revenue - pa.revenue) / pa.revenue : null,
            credit: Number(w.credit),
            outstanding: id === "direct" ? null : Number(w.outstanding),
          };
        })
        .filter((r) => !scope || r.id === scope)
        .sort((a, b) => b.revenue - a.revenue)
    : [];
  const sold = soldPerPlan(s, q, scope);
  const planIds = new Set([...d.byPlan.keys(), ...sold.keys()]);
  const plans = [...planIds]
    .map((id) => {
      const a = d.byPlan.get(id) ?? acc();
      return {
        id,
        name: s.plans.find((p) => p.id === id)?.name ?? id,
        sold: sold.get(id) ?? 0,
        active: a.esims.size,
        revenue: m(a.revenue),
        profit: money ? round2(round2(a.revenue) - round2(a.cost)) : 0,
        avgBytesPerEsim: a.esims.size ? (a.mb * MB) / a.esims.size : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.sold - a.sold);

  const revenue = round2(d.cur.revenue);
  const cost = round2(d.cur.cost);
  const prevRevenue = round2(d.prev.revenue);
  const prevCost = round2(d.prev.cost);
  return {
    scope: "tenant",
    money,
    kpis: {
      revenue: trend(m(revenue), cmp(m(prevRevenue))),
      cost: trend(m(cost), cmp(m(prevCost))),
      profit: trend(m(revenue - cost), cmp(m(prevRevenue - prevCost))),
      marginPercent: trend(money ? margin(d.cur.revenue, d.cur.cost) : 0, cmp(money ? margin(d.prev.revenue, d.prev.cost) : 0)),
      bytes: trend(d.cur.mb * MB, cmp(d.prev.mb * MB)),
      activeEsims: trend(d.cur.esims.size, cmp(d.prev.esims.size)),
      estimated: { revenue: m(d.est.revenue), cost: m(d.est.cost), profit: money ? round2(round2(d.est.revenue) - round2(d.est.cost)) : 0 },
      supplier: {
        balance: money ? balance : 0,
        avgDailyCost: m(avgDailyCost),
        runwayDays: money ? runwayDays : null,
        level: money ? supplierLevel : "ok",
        warnDays: st.supplierRunwayWarnDays,
        criticalDays: st.supplierRunwayCriticalDays,
      },
      stock: { free: st.freeStock, avgDailySales, daysLeft, level: stockLevel, warnDays: st.stockRunwayWarnDays, criticalDays: st.stockRunwayCriticalDays },
    },
    series: d.buckets.map((b, i) => {
      const x = d.series.get(b)!;
      const r = round2(x.revenue);
      const k = round2(x.cost);
      return { bucket: b, bytes: x.mb * MB, estimated: x.estimated, revenue: m(r), cost: m(k), profit: m(r - k), previousRevenue: q.compare && money ? round2(d.prevByIndex[i]?.revenue ?? 0) : null };
    }),
    attention,
    countries: [...d.byCountry.entries()]
      .map(([iso2, a]) => ({ iso2, name: countryName(iso2), revenue: m(a.revenue), cost: m(a.cost), profit: money ? round2(round2(a.revenue) - round2(a.cost)) : 0, bytes: a.mb * MB, marginPercent: money ? margin(a.revenue, a.cost) : 0 }))
      .sort((a, b) => b.revenue - a.revenue || b.bytes - a.bytes),
    networks: [...d.byNetwork.entries()]
      .map(([id, a]) => {
        const n = NETWORK_BY_ID.get(id)!;
        return { id, operator: n.operator, iso2: n.iso2, country: n.country, revenue: m(a.revenue), cost: m(a.cost), profit: money ? round2(round2(a.revenue) - round2(a.cost)) : 0, bytes: a.mb * MB };
      })
      .sort((a, b) => b.bytes - a.bytes),
    resellers,
    plans,
    topEsims: topEsims(
      s,
      d,
      (base, a, e): TenantTopEsim => ({
        ...base,
        resellerName: e.resellerId ? (s.resellers.find((r) => r.id === e.resellerId)?.companyName ?? e.resellerId) : "Direct sales",
        cost: money ? round2(a.cost) : 0,
        revenue: money ? round2(a.revenue) : null,
        profit: money ? round2(round2(a.revenue) - round2(a.cost)) : null,
      }),
      (r) => (money ? r.cost : null),
    ),
    // the whole tenant: switching reseller doesn't empty the other lists
    options: filterOptions(s, null),
    live: liveEvents(s, scope, true),
    signalCountries: signalCountries(s, scope),
    generatedAt: new Date().toISOString(),
  };
}

function resellerOverview(c: Caller, q: OverviewQuery): ResellerOverview {
  const s = c.s;
  const rid = c.resellerId!;
  const d = collect(s, q, { resellerId: rid, planId: q.planId, iso2: q.iso2, networkId: q.networkId });
  const cmp = <T,>(v: T) => (q.compare ? v : null);
  const w = walletOfReseller(s, rid);
  const summary = walletSummary(s, w);
  // the wallet's credit and "about N days left" (average daily usage of the last 7 days), as on the wallet page
  const info = creditInfo(s, w);
  const credit = Number(info.credit);
  const avgDailySpend = Number(info.avgDailySpend);
  const runwayDays = info.daysLeft;
  const outstanding = Number(summary.outstanding);
  const level: RunwayLevel = info.creditStatus === "stopped" || info.creditStatus === "critical" ? "critical" : info.creditStatus === "low" ? "warning" : "ok";

  const pendingTopups = s.topups.filter((t) => t.resellerId === rid && t.status === "pending").length;
  const attention: AttentionItem[] = [
    { key: "credit_stopped" as const, label: "Your eSIMs are stopped: no credit", count: info.creditStatus === "stopped" ? 1 : 0, href: "/esim/wallet", tone: "danger" as const, detail: `€${credit.toFixed(2)} credit` },
    { key: "outstanding" as const, label: "Outstanding amount to pay", count: outstanding > 0 ? 1 : 0, href: "/esim/wallet", tone: "danger" as const, detail: outstanding > 0 ? `€${outstanding.toFixed(2)}` : undefined },
    { key: "credit_low" as const, label: info.creditStatus === "critical" ? "Credit is critical" : "Credit is low", count: info.creditStatus === "low" || info.creditStatus === "critical" ? 1 : 0, href: "/esim/wallet", tone: info.creditStatus === "critical" ? ("danger" as const) : ("warning" as const), detail: `€${credit.toFixed(2)} credit` },
    { key: "topups" as const, label: "Top-up waiting for approval", count: pendingTopups, href: "/esim/wallet", tone: "info" as const },
  ].filter((a) => a.count > 0);

  const sold = soldPerPlan(s, q, rid);
  const planIds = new Set([...d.byPlan.keys(), ...sold.keys()]);
  const esimsOfCustomer = new Map<string, number>();
  for (const e of s.esims) if (e.resellerId === rid && e.customerId) esimsOfCustomer.set(e.customerId, (esimsOfCustomer.get(e.customerId) ?? 0) + 1);

  return {
    scope: "reseller",
    kpis: {
      spend: trend(round2(d.cur.charged), cmp(round2(d.prev.charged))),
      bytes: trend(d.cur.mb * MB, cmp(d.prev.mb * MB)),
      activeEsims: trend(d.cur.esims.size, cmp(d.prev.esims.size)),
      estimatedSpend: round2(d.est.charged),
      customers: s.customers.filter((x) => x.resellerId === rid).length,
      wallet: { credit: round2(credit), outstanding, avgDailySpend: round2(avgDailySpend), runwayDays, level, creditStatus: info.creditStatus, stoppedAt: info.stoppedAt },
    },
    series: d.buckets.map((b, i) => {
      const x = d.series.get(b)!;
      return { bucket: b, bytes: x.mb * MB, estimated: x.estimated, spend: round2(x.charged), previousSpend: q.compare ? round2(d.prevByIndex[i]?.charged ?? 0) : null };
    }),
    attention,
    countries: [...d.byCountry.entries()].map(([iso2, a]) => ({ iso2, name: countryName(iso2), spend: round2(a.charged), bytes: a.mb * MB })).sort((a, b) => b.spend - a.spend),
    networks: [...d.byNetwork.entries()]
      .map(([id, a]) => {
        const n = NETWORK_BY_ID.get(id)!;
        return { id, operator: n.operator, iso2: n.iso2, country: n.country, spend: round2(a.charged), bytes: a.mb * MB };
      })
      .sort((a, b) => b.bytes - a.bytes),
    plans: [...planIds]
      .map((id) => {
        const a = d.byPlan.get(id) ?? acc();
        return { id, name: s.plans.find((p) => p.id === id)?.name ?? id, sold: sold.get(id) ?? 0, active: a.esims.size, spend: round2(a.charged), avgBytesPerEsim: a.esims.size ? (a.mb * MB) / a.esims.size : 0 };
      })
      .sort((a, b) => b.spend - a.spend || b.sold - a.sold),
    customers: [...d.byCustomer.entries()]
      .map(([id, a]) => ({ id, name: s.customers.find((x) => x.id === id)?.name ?? "Customer", esims: esimsOfCustomer.get(id) ?? a.esims.size, spend: round2(a.charged), bytes: a.mb * MB }))
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 10),
    topEsims: topEsims(s, d, (base, a): ResellerTopEsim => ({ ...base, spend: round2(a.charged) }), (r) => r.spend),
    options: filterOptions(s, rid),
    live: liveEvents(s, rid, false),
    signalCountries: signalCountries(s, rid),
    generatedAt: new Date().toISOString(),
  };
}

export const demoOverview = {
  /** The dashboard in the viewer's scope. Resellers and assistants always get their own scope. */
  getOverview: (q: OverviewQuery) =>
    read((): Overview => {
      const c = authorize("dashboard");
      return c.tenant ? tenantOverview(c, q) : resellerOverview(c, q);
    }),
};

export type OverviewApi = typeof demoOverview;
