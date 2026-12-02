/**
 * The dashboard's "Top eSIMs": the ranking, the status dot and the "Unusual"
 * badge. Pure rules shared by the demo API and its tests; the backend returns
 * the same fields (backlog BB-55).
 */
import type { PlanState } from "./status";

/** How many eSIMs the card ranks. */
export const TOP_ESIMS = 10;
/** Default "Unusual" threshold: more than this many times the template's median (Settings). */
export const DEFAULT_UNUSUAL_MULTIPLE = 3;
/** A median needs a few eSIMs to mean anything: fewer on the template, no badge. */
export const UNUSUAL_MIN_PEERS = 3;

export function median(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export type Unusual = { times: number; medianBytes: number; peers: number };

/**
 * Which eSIMs used unusually much on a template in the period: more than
 * `multiple` × the median of every eSIM that used data on the same template
 * (in the same scope and filters), when at least `minPeers` eSIMs did.
 * `rows`: data per eSIM per template in the period.
 */
export function unusualUsage(rows: readonly { esimId: string; planId: string; bytes: number }[], multiple: number, minPeers = UNUSUAL_MIN_PEERS): Map<string, Unusual & { planId: string }> {
  const byPlan = new Map<string, { esimId: string; bytes: number }[]>();
  for (const r of rows) {
    if (!(r.bytes > 0)) continue;
    const list = byPlan.get(r.planId) ?? [];
    list.push(r);
    byPlan.set(r.planId, list);
  }
  const out = new Map<string, Unusual & { planId: string }>();
  for (const [planId, list] of byPlan) {
    if (list.length < minPeers) continue;
    const m = median(list.map((x) => x.bytes));
    if (!(m > 0)) continue;
    for (const x of list) {
      if (x.bytes <= multiple * m) continue;
      const times = x.bytes / m;
      const prev = out.get(x.esimId);
      // an eSIM on several templates keeps its most unusual one
      if (!prev || times > prev.times) out.set(x.esimId, { planId, times, medianBytes: m, peers: list.length });
    }
  }
  return out;
}

/** The top `n` by `value` (largest first; ties: more data, then name). Zero values are left out. */
export function rankTop<T extends { bytes: number; name: string }>(items: readonly T[], value: (t: T) => number, n = TOP_ESIMS): T[] {
  return items
    .filter((t) => value(t) > 0)
    .sort((a, b) => value(b) - value(a) || b.bytes - a.bytes || a.name.localeCompare(b.name))
    .slice(0, n);
}

export type TopEsimStatus = "active" | "blocked" | "suspended" | "stopped" | "inactive";

/**
 * The status dot: suspended eSIMs first; then active when a package can carry
 * data; else stopped (no credit), blocked, or inactive (nothing running).
 */
export function topEsimStatus(esimStatus: string, states: readonly PlanState[]): TopEsimStatus {
  if (esimStatus === "SUSPENDED") return "suspended";
  if (esimStatus === "END_OF_LIFE") return "inactive";
  if (states.some((s) => s === "active" || s === "pending_first_use")) return "active";
  if (states.includes("stopped_no_credit")) return "stopped";
  if (states.includes("blocked_by_admin")) return "blocked";
  return "inactive";
}

/** "×4.2" style multiple for the badge tooltip. */
export function formatTimes(times: number): string {
  return times >= 10 ? String(Math.round(times)) : (Math.round(times * 10) / 10).toString();
}
