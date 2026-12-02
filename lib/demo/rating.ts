/**
 * Rating: the one place usage becomes money (spec 8.32). Every usage line is
 * one package, one day, one network:
 *
 *   price per MB = Yesim €/MB × (1 + markup) × (1 − discount)
 *
 * with the Yesim price in force that day and the markup and discount in force
 * at the moment the data was used: a change applies from the moment it is
 * saved, so a day with a change is split there (the demo spreads a day's data
 * evenly over the day; today's runs up to when the demo data was made). Charges,
 * credit, the ledger, statements, the dashboard and the profit report are all
 * built from these lines, so every page agrees to the cent. A package's charge
 * for a day is the sum of its network lines, rounded to cents once.
 *
 * Direct sales are charged to the house wallet at Yesim cost; their revenue
 * is the retail price (Yesim × (1 + retail markup)).
 *
 * Estimated days (today, yesterday and late reports) are priced provisionally:
 * the meter doesn't know which network carried the data yet. The provisional
 * price is the eSIM's last known network (its most recent network, as shown
 * in "Last seen") when that network is in the template's zone and priced,
 * otherwise the zone's median Yesim €/MB that day. Never the zone's most
 * expensive network. The estimated charge is taken from the credit at once;
 * the nightly report re-prices the day exactly per network
 * (Final). A trip across countries uses each leg's network.
 */
import { addDays } from "@/lib/platform/dates";
import type { SponsorId } from "@/lib/platform/sponsors";
import { forSponsor, NETWORK_BY_ID, zoneNetworks, zoneSponsor } from "./catalogue";
import type { DPackage, DPriceVersion, DState } from "./model";

export type RatedLine = {
  date: string;
  packageId: string;
  esimId: string;
  planId: string;
  /** null = direct sale (house wallet). */
  resellerId: string | null;
  networkId: string;
  iso2: string;
  mb: number;
  /** Yesim €/MB that day. */
  costPerMb: number;
  /** Markup % (reseller), or the retail markup % for direct sales. */
  markupPercent: number;
  discountPercent: number;
  /** The buyer's price per MB (reseller price; direct sales: Yesim cost). */
  pricePerMb: number;
  /** What we pay Yesim. */
  cost: number;
  /** What the buyer's wallet is charged (unrounded). */
  amount: number;
  /** Our revenue: the reseller charge, or the retail price for direct sales. */
  revenue: number;
  /** Markup and discount in euros (for the waterfall). */
  markupAmount: number;
  discountAmount: number;
  estimated: boolean;
  /** How an estimated line was priced: the eSIM's last known network, or the zone's median. Null when final. */
  provisional: ProvisionalBasis | null;
  version: number;
};

export type ProvisionalBasis = { basis: "last_network"; networkId: string } | { basis: "zone_median" };

export function round2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// ------------------------------------------------------------------ rates

/** The price list version in force on a day (versions sorted oldest first). */
export function versionAt(s: DState, date: string): DPriceVersion {
  let v = s.priceVersions[0]!;
  for (const x of s.priceVersions) if (x.effectiveFrom <= date) v = x;
  return v;
}

/**
 * Yesim €/MB of a network on a day for a sponsor: today's price, undone
 * through later versions that changed it (SP06's follows SP05's, demo).
 */
export function costAt(s: DState, networkId: string, date: string, sponsor: SponsorId = "SP05"): number | null {
  return forSponsor(sponsor, networkId, sp05CostAt(s, networkId, date));
}

function sp05CostAt(s: DState, networkId: string, date: string): number | null {
  let cost = NETWORK_BY_ID.get(networkId)?.costPerMb ?? null;
  if (cost === null) return null;
  for (let i = s.priceVersions.length - 1; i >= 0; i--) {
    const v = s.priceVersions[i]!;
    if (v.effectiveFrom <= date) break;
    const c = v.changes.find((x) => x.networkId === networkId);
    if (c) cost = c.oldCost;
  }
  return cost;
}

const ms = (iso: string) => Date.parse(iso);

/** Markup % in force at a moment (ms); before the first entry, the starting markup. */
export function markupAtTime(s: DState, resellerId: string, t: number): number {
  let m: number | null = null;
  let mAt = -Infinity;
  let first: number | null = null;
  let firstAt = Infinity;
  for (const h of s.markupHistory) {
    if (h.resellerId !== resellerId) continue;
    const at = ms(h.effectiveAt);
    if (at < firstAt) {
      firstAt = at;
      first = h.markupPercent;
    }
    if (at <= t && at >= mAt) {
      mAt = at;
      m = h.markupPercent;
    }
  }
  return m ?? first ?? s.resellers.find((r) => r.id === resellerId)?.markupPercent ?? s.settings.defaultMarkupPercent;
}

/** The retail markup for direct sales at a moment (history kept under the id "house"). */
export function retailAtTime(s: DState, t: number): number {
  let m: number | null = null;
  let mAt = -Infinity;
  for (const h of s.markupHistory)
    if (h.resellerId === "house" && ms(h.effectiveAt) <= t && ms(h.effectiveAt) >= mAt) {
      mAt = ms(h.effectiveAt);
      m = h.markupPercent;
    }
  return m ?? s.settings.retailMarkupPercent;
}

/** The most specific discount in force at a moment (reseller + plan over reseller only). */
export function discountAtTime(s: DState, resellerId: string, planId: string | null, t: number): number {
  const live = s.discounts.filter((d) => d.resellerId === resellerId && ms(d.effectiveAt) <= t && (!d.endedAt || t < ms(d.endedAt)));
  return ((planId ? live.find((d) => d.planId === planId) : undefined) ?? live.find((d) => d.planId === null))?.percent ?? 0;
}

/** A day's window in ms (Colombo): midnight to midnight, or to when the demo data was made for today. */
export function dayWindow(s: DState, date: string): [number, number] {
  const start = ms(`${date}T00:00:00+05:30`);
  const end = start + 86400000;
  return [start, date === s.seededOn ? Math.max(start + 60000, Math.min(end, ms(s.seededAt))) : end];
}

/** Markup at the end of a day (convenience for reports and tests). */
export function markupAt(s: DState, resellerId: string, date: string) {
  return markupAtTime(s, resellerId, dayWindow(s, date)[1] - 1);
}
export function discountAt(s: DState, resellerId: string, planId: string | null, date: string) {
  return discountAtTime(s, resellerId, planId, dayWindow(s, date)[1] - 1);
}

type Segment = { share: number; markup: number; discount: number };
/** A day's rate periods for one buyer: split where a markup, retail markup or discount change was saved. */
function segments(s: DState, owner: string | null, planId: string, date: string): Segment[] {
  const [start, end] = dayWindow(s, date);
  const cuts = new Set<number>();
  const within = (iso: string | null) => {
    if (!iso) return;
    const t = ms(iso);
    if (t > start && t < end) cuts.add(t);
  };
  for (const h of s.markupHistory) if (h.resellerId === (owner ?? "house")) within(h.effectiveAt);
  if (owner)
    for (const d of s.discounts)
      if (d.resellerId === owner) {
        within(d.effectiveAt);
        within(d.endedAt);
      }
  const points = [start, ...[...cuts].sort((a, b) => a - b), end];
  const out: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const t = points[i]!;
    const seg = {
      share: (points[i + 1]! - t) / (end - start),
      markup: owner === null ? retailAtTime(s, t) : markupAtTime(s, owner, t),
      discount: owner === null ? 0 : discountAtTime(s, owner, planId, t),
    };
    const last = out[out.length - 1];
    if (last && last.markup === seg.markup && last.discount === seg.discount) last.share += seg.share;
    else out.push(seg);
  }
  return out;
}

/** Estimated until the nightly report: the last two days, and late report days. */
export function isEstimated(s: DState, resellerId: string | null, date: string) {
  return date >= addDays(s.seededOn, -1) || (s.lateDays[resellerId ?? "house"] ?? []).includes(date);
}

// ------------------------------------------------------------------ lines

function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** The networks a package used on a usage day: its trip leg, else its own. */
export function legAt(p: DPackage, dayIndex: number): { networkId: string; altNetworkId: string | null } {
  if (!p.legs?.length) return { networkId: p.networkId, altNetworkId: p.altNetworkId };
  let leg = p.legs[0]!;
  for (const l of p.legs) if (l.from <= dayIndex) leg = l;
  return leg;
}

/** Every network a package used (all legs). */
export function packageNetworks(p: DPackage): string[] {
  const legs = p.legs?.length ? p.legs : [{ networkId: p.networkId, altNetworkId: p.altNetworkId }];
  return [...new Set(legs.flatMap((l) => (l.altNetworkId ? [l.networkId, l.altNetworkId] : [l.networkId])))];
}

const zoneMedianCache = new Map<string, number>();
/** The median Yesim €/MB among a zone's priced networks on a day (the provisional price when the network isn't known). */
export function zoneMedianCost(s: DState, zoneId: string, date: string): number {
  const key = `${s.seededAt}|${s.priceVersions.length}|${zoneId}|${date}`;
  const hit = zoneMedianCache.get(key);
  if (hit !== undefined) return hit;
  const sponsor = zoneSponsor(zoneId);
  const costs = zoneNetworks(zoneId)
    .map((n) => costAt(s, n.id, date, sponsor))
    .filter((c): c is number => c !== null && c > 0)
    .sort((a, b) => a - b);
  const mid = Math.floor(costs.length / 2);
  const median = costs.length === 0 ? 0 : costs.length % 2 ? costs[mid]! : (costs[mid - 1]! + costs[mid]!) / 2;
  if (zoneMedianCache.size > 5000) zoneMedianCache.clear();
  zoneMedianCache.set(key, median);
  return median;
}

/** Most recent usage day and network per eSIM (rebuilt when packages are added or the demo data is remade). */
const lastNetworkCache = new WeakMap<DState, { stamp: string; byEsim: Map<string, { date: string; networkId: string }> }>();
/** Drops the cached last known networks (the seed calls it after editing usage in place). */
export function forgetLastNetworks(s: DState) {
  lastNetworkCache.delete(s);
}

/**
 * The eSIM's last known network: the network of its most recent usage day
 * (the supplier's location updates; the same network "Last seen" shows).
 */
export function lastKnownNetwork(s: DState, esimId: string): { date: string; networkId: string } | null {
  const stamp = `${s.seededAt}|${s.packages.length}`;
  let hit = lastNetworkCache.get(s);
  if (!hit || hit.stamp !== stamp) {
    const byEsim = new Map<string, { date: string; networkId: string }>();
    for (const p of s.packages) {
      const u = s.usage[p.id];
      if (!u) continue;
      let i = u.mb.length - 1;
      while (i >= 0 && !(u.mb[i]! > 0)) i--;
      if (i < 0) continue;
      const date = addDays(u.start, i);
      const best = byEsim.get(p.esimId);
      if (!best || date > best.date) byEsim.set(p.esimId, { date, networkId: legAt(p, i).networkId });
    }
    hit = { stamp, byEsim };
    lastNetworkCache.set(s, hit);
  }
  return hit.byEsim.get(esimId) ?? null;
}

/**
 * The provisional Yesim €/MB of an estimated day: the eSIM's last known
 * network when it's in the template's zone and priced that day, else the
 * zone's median (never the most expensive network).
 */
export function provisionalCost(s: DState, esimId: string, zoneId: string, date: string): { cost: number; provisional: ProvisionalBasis } {
  const sponsor = zoneSponsor(zoneId);
  const last = lastKnownNetwork(s, esimId);
  if (last && zoneNetworks(zoneId).some((n) => n.id === last.networkId)) {
    const c = costAt(s, last.networkId, date, sponsor);
    if (c !== null && c > 0) return { cost: c, provisional: { basis: "last_network", networkId: last.networkId } };
  }
  return { cost: zoneMedianCost(s, zoneId, date), provisional: { basis: "zone_median" } };
}

/** Share of a day's data on the second network (0 on most days). */
function altShare(altNetworkId: string | null, p: DPackage, dayIndex: number) {
  if (!altNetworkId) return 0;
  const h = hash(`${p.id}:${dayIndex}`);
  return h < 0.35 ? 0.2 + (h / 0.35) * 0.5 : 0;
}

export function packageOwner(s: DState, p: DPackage) {
  // after a transfer, past packages stay with the owner they were sold under
  if (p.ownerResellerId !== undefined) return p.ownerResellerId;
  return s.esims.find((e) => e.id === p.esimId)?.resellerId ?? null;
}

/** The rated lines of one package on one day (index into its usage array). */
export function packageDayLines(s: DState, p: DPackage, dayIndex: number, owner: string | null = packageOwner(s, p)): RatedLine[] {
  const u = s.usage[p.id];
  const mbDay = u?.mb[dayIndex] ?? 0;
  if (!u || !mbDay) return [];
  const date = addDays(u.start, dayIndex);
  const leg = legAt(p, dayIndex);
  const share = altShare(leg.altNetworkId, p, dayIndex);
  const parts: [string, number][] = share > 0 ? [[leg.networkId, 1 - share], [leg.altNetworkId!, share]] : [[leg.networkId, 1]];
  const estimated = isEstimated(s, owner, date);
  // estimated: the last known network's price (else the zone median) until the nightly report says which network was used
  const planZone = s.plans.find((x) => x.id === p.planId)?.zoneId;
  const sponsor = planZone ? zoneSponsor(planZone) : "SP05";
  const prov = estimated && planZone ? provisionalCost(s, p.esimId, planZone, date) : null;
  const version = versionAt(s, date).version;
  const direct = owner === null;
  const segs = segments(s, owner, p.planId, date);
  return parts.flatMap(([networkId, f]) => {
    const cost = prov?.cost ?? costAt(s, networkId, date, sponsor) ?? 0;
    return segs.map((seg) => {
      const mb = mbDay * f * seg.share;
      const resellerPrice = cost * (1 + seg.markup / 100) * (1 - seg.discount / 100);
      const pricePerMb = direct ? cost : resellerPrice;
      return {
        date,
        packageId: p.id,
        esimId: p.esimId,
        planId: p.planId,
        resellerId: owner,
        networkId,
        iso2: NETWORK_BY_ID.get(networkId)?.iso2 ?? "--",
        mb,
        costPerMb: cost,
        markupPercent: seg.markup,
        discountPercent: seg.discount,
        pricePerMb,
        cost: mb * cost,
        amount: mb * pricePerMb,
        revenue: mb * resellerPrice,
        markupAmount: mb * cost * (seg.markup / 100),
        discountAmount: mb * cost * (1 + seg.markup / 100) * (seg.discount / 100),
        estimated,
        provisional: prov?.provisional ?? null,
        version,
      };
    });
  });
}

/** A package's charge for a day: its network lines summed, rounded to cents once. */
export function dayCharge(lines: RatedLine[]) {
  return round2(lines.reduce((a, l) => a + l.amount, 0));
}

/** Walks every rated package-day (optionally only some packages / dates). */
export function forEachPackageDay(
  s: DState,
  fn: (p: DPackage, date: string, lines: RatedLine[], charge: number, owner: string | null) => void,
  filter: { packages?: (p: DPackage, owner: string | null) => boolean; from?: string; to?: string } = {},
) {
  for (const p of s.packages) {
    const u = s.usage[p.id];
    if (!u) continue;
    const owner = packageOwner(s, p);
    if (filter.packages && !filter.packages(p, owner)) continue;
    u.mb.forEach((mb, i) => {
      if (!mb) return;
      const date = addDays(u.start, i);
      if ((filter.from && date < filter.from) || (filter.to && date > filter.to)) return;
      const lines = packageDayLines(s, p, i, owner);
      fn(p, date, lines, dayCharge(lines), owner);
    });
  }
}

/** A package's total charges so far, split final / estimated (cents). */
export function packageCharges(s: DState, p: DPackage) {
  let final = 0;
  let estimated = 0;
  const u = s.usage[p.id];
  if (!u) return { final, estimated };
  const owner = packageOwner(s, p);
  u.mb.forEach((mb, i) => {
    if (!mb) return;
    const lines = packageDayLines(s, p, i, owner);
    const c = dayCharge(lines);
    if (lines[0]?.estimated) estimated += c;
    else final += c;
  });
  return { final: round2(final), estimated: round2(estimated) };
}
