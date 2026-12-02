/**
 * Location zones: the numbers shared by the zone page, the zone builder and
 * "Move templates to this zone". Pure (no store access), so the demo and the
 * pages compute them the same way and tests can pin them.
 *
 * - Price statistics: min / median / max €/GB over the priced networks, and
 *   the spread (max ÷ min) with its warning.
 * - A typical package's cost: data × the zone's median network × (1 + markup).
 * - Builder filters: sponsor (by the caller), region search, technology,
 *   "exclude networks above €X/GB", "exclude networks without price".
 */
import { tr } from "@/lib/i18n/translate";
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

/** A typical package's cost in EUR (2 decimals): data × the median €/MB × (1 + markup). Null when nothing is priced. */
export function typicalCost(nets: readonly Pick<ZoneNetworkRow, "costPerMb">[], dataBytes: number, markupPercent: number): number | null {
  const stats = priceStats(nets);
  if (!stats) return null;
  const v = (dataBytes / GB_BYTES) * stats.median * (1 + markupPercent / 100);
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
  /** A typical package of the sample data amount at the default markup (median network). */
  sampleTypical: number | null;
  sampleGb: number;
};

/** The builder's live summary while choosing networks. */
export function zoneSummary(selected: readonly ZoneNetworkRow[], sampleGb: number, markupPercent: number): ZoneSummary {
  return {
    countries: new Set(selected.filter((n) => /^[A-Z]{2}$/.test(n.iso2)).map((n) => n.iso2)).size,
    networks: selected.length,
    unpriced: selected.filter((n) => !(n.costPerMb !== null && n.costPerMb > 0)).length,
    stats: priceStats(selected),
    sampleTypical: typicalCost(selected, sampleGb * GB_BYTES, markupPercent),
    sampleGb,
  };
}

/** Validation for "Build a zone". */
export function validateZone(input: { name: string; networkIds: readonly string[] }, takenNames: readonly string[]): Record<string, string> {
  const e: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) e.name = tr("Enter a zone name.");
  else if (name.length > 48) e.name = tr("Keep the name to 48 characters.");
  else if (takenNames.some((x) => x.toLowerCase() === name.toLowerCase())) e.name = tr("A zone with this name exists. Zone names can't be reused (renaming is only in the supplier portal).");
  if (!input.networkIds.length) e.networks = tr("Choose at least one network.");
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
