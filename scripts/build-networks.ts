/**
 * Builds the demo catalogue from the reference files.
 *
 *   docs/reference/PriceList.csv            networks and supplier prices
 *   docs/reference/location_zones_list.csv  real zones (TADIG membership)
 *     ->  lib/demo/seed/catalogue.json
 *
 * One row per network (duplicates in the CSV are merged). A blank data price
 * means the network is unavailable (null, never 0). Satellite rows have no
 * country (iso2 "--"). Zones are the real ones from the supplier's zones
 * export (TEST_LZ, ENIGMA_LZ, Italy), networks with or without a price, plus
 * the SP06 "Orange" zone (~135 countries), derived from ENIGMA_LZ because
 * the export only has SP05's zones (marked demoZone). Run: pnpm build:networks
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadSupplierZones, resolveZoneMembers } from "../lib/platform/zones";

const root = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

// Short display names for long country names (compact UI like the globe chips).
const SHORT: Record<string, string> = { AE: "UAE", GB: "UK", US: "USA" };

function parse(line: string): string[] {
  return [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => (m[2] ?? m[1] ?? "").trim());
}

type Network = {
  id: string;
  iso2: string;
  country: string;
  operator: string;
  tadigs: string[];
  mccMnc: string;
  costPerMb: number | null;
  lte: boolean;
  nr: boolean;
  volte: boolean;
};

const seen = new Map<string, Network>();
for (const line of read("docs/reference/PriceList.csv").split("\n").slice(1)) {
  if (!line.trim()) continue;
  const c = parse(line);
  const rawIso = (c[2] ?? "").toUpperCase();
  const iso2 = /^[A-Z]{2}$/.test(rawIso) ? rawIso : "--";
  const operator = (c[3] ?? "").replace(/\s+/g, " ").trim();
  const mccMnc = c[5] ?? "";
  const key = `${iso2}|${operator}|${mccMnc}`;
  if (seen.has(key)) continue;
  const raw = c[6] ?? "";
  const price = Number(raw);
  seen.set(key, {
    id: `n${seen.size + 1}`,
    iso2,
    country: iso2 === "--" ? "Satellite networks" : (SHORT[iso2] ?? c[0] ?? iso2),
    operator,
    tadigs: (c[4] ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    mccMnc,
    costPerMb: raw !== "" && Number.isFinite(price) && price > 0 ? price : null,
    lte: c[10] === "true",
    nr: c[11] === "true",
    volte: c[12] === "true",
  });
}
const networks = [...seen.values()];
const byTadig = new Map<string, Network>();
for (const n of networks) for (const t of n.tadigs) byTadig.set(t, n);

// Real zones (TEST_LZ, ENIGMA_LZ, Italy), loaded through the same interface the
// data layer uses for the zone commands or the portal's zones export.
const real = await loadSupplierZones({ kind: "csv", fileName: "location_zones_list.csv", text: read("docs/reference/location_zones_list.csv") });

const priced = (n: Network) => n.costPerMb !== null;
const supplierZones = real.map((z) => ({ id: `lz${z.supplierZoneId}`, name: z.name, sponsor: z.sponsor, source: "supplier" as const, demoZone: false, ...resolveZoneMembers(z, byTadig) }));

/*
 * The real "Orange" zone (sponsor SP06, ~135 countries) isn't in our zones
 * export (it only has SP05's zones), so the demo derives it from ENIGMA_LZ:
 * its 135 countries with the cheapest priced network (all of each kept
 * country's ENIGMA_LZ networks, priced or not). Marked as a demo zone.
 */
const ORANGE_COUNTRIES = 135;
const enigma = supplierZones.find((z) => z.name === "ENIGMA_LZ")!;
const enigmaNets = enigma.networkIds.map((id) => networks.find((n) => n.id === id)!).filter((n) => n.iso2 !== "--");
const cheapest = new Map<string, number>();
for (const n of enigmaNets) if (priced(n)) cheapest.set(n.iso2, Math.min(cheapest.get(n.iso2) ?? Infinity, n.costPerMb!));
const keep = new Set([...cheapest].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).slice(0, ORANGE_COUNTRIES).map(([iso]) => iso));

const zones = [
  ...supplierZones,
  {
    id: "z-orange",
    name: "Orange",
    sponsor: "SP06",
    source: "demo" as const,
    demoZone: true,
    networkIds: enigmaNets.filter((n) => keep.has(n.iso2)).map((n) => n.id),
    missingTadigs: [] as string[],
  },
];

writeFileSync(
  new URL("lib/demo/seed/catalogue.json", root),
  JSON.stringify({ source: ["docs/reference/PriceList.csv", "docs/reference/location_zones_list.csv"], networks, zones }),
);
console.log(`networks: ${networks.length}, unpriced: ${networks.filter((n) => !priced(n)).length}`);
for (const z of zones) console.log(`  ${z.name}: ${z.networkIds.length} networks${z.missingTadigs.length ? `, ${z.missingTadigs.length} TADIGs not in the price list` : ""}`);
