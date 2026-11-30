/**
 * Location zones: the numbers shared by the zone page, the zone builder and
 * "Move templates to this zone". Pure (no store access), so the demo and the
 * pages compute them the same way and tests can pin them.
 *
 * - Price statistics: min / median / max €/GB over the priced networks, and
 *   the spread (max ÷ min) with its warning.
 * - The default hold: data × the zone's most expensive network × (1 + markup).
 *   The most expensive network "sets the default hold".
 * - Builder filters: sponsor (by the caller), region search, technology,
 *   "exclude networks above €X/GB", "exclude networks without price".
 */
import { GB_BYTES } from "./template-form";

/** A network as the builder and zone pages see it: supplier €/MB in the zone's sponsor (null = no price). */
export type ZoneNetworkRow = {
  id: string;
  iso2: string;
  country: string;
  operator: string;
  tadigs: string[];
  mccMnc: string;
  lte: boolean;
  nr: boolean;
  volte: boolean;
  costPerMb: number | null;
};

export type PriceStats = { min: number; median: number; max: number; spread: number };

const MB_PER_GB = 1024;

/** €/GB statistics over priced networks, or null when nothing is priced. */
export function priceStats(nets: readonly Pick<ZoneNetworkRow, "costPerMb">[]): PriceStats | null {
  const v = nets
    .map((n) => n.costPerMb)
    .filter((x): x is number => typeof x === "number" && x > 0)
    .map((x) => x * MB_PER_GB)
    .sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  const median = v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
  return { min: v[0]!, median, max: v[v.length - 1]!, spread: v[v.length - 1]! / v[0]! };
}

/** The network that sets the default hold: the most expensive priced one. */
export function holdSetter<T extends Pick<ZoneNetworkRow, "costPerMb">>(nets: readonly T[]): T | null {
  let best: T | null = null;
  for (const n of nets) if (n.costPerMb !== null && n.costPerMb > 0 && (!best || n.costPerMb > best.costPerMb!)) best = n;
  return best;
}

/** Default hold in EUR (2 decimals): data × the dearest €/MB × (1 + markup). Null when nothing is priced. */
export function defaultHold(nets: readonly Pick<ZoneNetworkRow, "costPerMb">[], dataBytes: number, markupPercent: number): number | null {
  const top = holdSetter(nets);
  if (!top) return null;
  const v = (dataBytes / (GB_BYTES / MB_PER_GB)) * top.costPerMb! * (1 + markupPercent / 100);
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export type BuilderFilters = {
  /** Country or operator, region search. */
  q?: string;
  tech?: "4g" | "5g" | null;
  /** Exclude networks above this supplier €/GB. */
  maxPerGb?: number | null;
  excludeUnpriced?: boolean;
};

/** Networks the builder lists after its filters (the selection itself is kept separately). */
export function filterBuilderNetworks<T extends ZoneNetworkRow>(nets: readonly T[], f: BuilderFilters): T[] {
  const q = f.q?.trim().toLowerCase();
  return nets.filter(
    (n) =>
      (!q || n.country.toLowerCase().includes(q) || n.operator.toLowerCase().includes(q) || n.iso2.toLowerCase() === q) &&
      (f.tech !== "4g" || n.lte) &&
      (f.tech !== "5g" || n.nr) &&
      (!f.excludeUnpriced || (n.costPerMb !== null && n.costPerMb > 0)) &&
      (f.maxPerGb == null || n.costPerMb === null || n.costPerMb * MB_PER_GB <= f.maxPerGb),
  );
}

export type ZoneSummary = {
  countries: number;
  networks: number;
  unpriced: number;
  stats: PriceStats | null;
  /** Default hold for the sample data amount at the default markup. */
  sampleHold: number | null;
  sampleGb: number;
};

/** The builder's live summary while choosing networks. */
export function zoneSummary(selected: readonly ZoneNetworkRow[], sampleGb: number, markupPercent: number): ZoneSummary {
  return {
    countries: new Set(selected.filter((n) => /^[A-Z]{2}$/.test(n.iso2)).map((n) => n.iso2)).size,
    networks: selected.length,
    unpriced: selected.filter((n) => !(n.costPerMb !== null && n.costPerMb > 0)).length,
    stats: priceStats(selected),
    sampleHold: defaultHold(selected, sampleGb * GB_BYTES, markupPercent),
    sampleGb,
  };
}

/** Validation for "Build a zone". */
export function validateZone(input: { name: string; networkIds: readonly string[] }, takenNames: readonly string[]): Record<string, string> {
  const e: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) e.name = "Enter a zone name.";
  else if (name.length > 48) e.name = "Keep the name to 48 characters.";
  else if (takenNames.some((x) => x.toLowerCase() === name.toLowerCase())) e.name = "A zone with this name exists. Zone names can't be reused (renaming is only in the supplier portal).";
  if (!input.networkIds.length) e.networks = "Choose at least one network.";
  return e;
}

/** Cheapest and most expensive priced network per country (the zone page marks them). */
export function countryExtremes(nets: readonly ZoneNetworkRow[]): Map<string, { cheapest: string; dearest: string }> {
  const by = new Map<string, ZoneNetworkRow[]>();
  for (const n of nets) if (n.costPerMb !== null && n.costPerMb > 0) by.set(n.iso2, [...(by.get(n.iso2) ?? []), n]);
  const out = new Map<string, { cheapest: string; dearest: string }>();
  for (const [iso2, list] of by) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.costPerMb! - b.costPerMb!);
    out.set(iso2, { cheapest: sorted[0]!.id, dearest: sorted[sorted.length - 1]!.id });
  }
  return out;
}

export type ReserveAdvice = {
  /** The most expensive priced networks, dearest first (up to 3). */
  top: { id: string; iso2: string; country: string; operator: string; perGb: number }[];
  medianPerGb: number;
  maxPerGb: number;
  /** What a package of `sampleGb` reserves from a reseller's wallet at the markup (sized for the dearest network). */
  sampleReserve: number;
  /** What a typical package of `sampleGb` costs the reseller (median network, same markup). */
  sampleTypical: number;
  /** The most expensive price is above `threshold` × the median: the reserve is high on this zone. */
  high: boolean;
  /** For "Build a zone without expensive networks": €/GB just above threshold × median (rounded up to 10 cents). */
  suggestedMaxPerGb: number;
};

/**
 * The zone page's "Reserve per package" card: the reserve is sized for the
 * most expensive network, so a few dear networks can make it far larger than
 * what a typical package costs. Null when nothing is priced.
 */
export function reserveAdvice(nets: readonly ZoneNetworkRow[], sampleGb: number, markupPercent: number, threshold: number): ReserveAdvice | null {
  const stats = priceStats(nets);
  if (!stats) return null;
  const m = 1 + markupPercent / 100;
  const top = nets
    .filter((n) => n.costPerMb !== null && n.costPerMb > 0)
    .sort((a, b) => b.costPerMb! - a.costPerMb!)
    .slice(0, 3)
    .map((n) => ({ id: n.id, iso2: n.iso2, country: n.country, operator: n.operator, perGb: n.costPerMb! * MB_PER_GB }));
  const cents = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
  return {
    top,
    medianPerGb: stats.median,
    maxPerGb: stats.max,
    sampleReserve: cents(sampleGb * stats.max * m),
    sampleTypical: cents(sampleGb * stats.median * m),
    high: stats.max > threshold * stats.median,
    suggestedMaxPerGb: Math.ceil(((threshold * stats.median) + 1e-9) * 10) / 10,
  };
}
