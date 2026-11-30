/**
 * Supplier location zones, from either source behind one interface:
 *
 * - "api": the supplier's zone commands (list the location zones, then each
 *   zone's networks), when our token may call them;
 * - "csv": the zones export from the supplier portal (same columns as
 *   docs/reference/location_zones_list.csv), like the price list import.
 *
 * Both give the same `SupplierZone[]`: a zone and its networks by TADIG.
 * Membership in our catalogue is by TADIG (`resolveZoneMembers`); TADIGs that
 * are not in the price list are reported, not invented. A zone may contain
 * networks without a price: plans can still use it (Q-UNPRICED-ZONES).
 *
 * No imports on purpose: scripts/build-networks.ts uses it under tsx.
 */

export type SupplierZoneMember = { country: string; operator: string; tadig: string };

export type SupplierZone = {
  /** The supplier's zone id ("LZ ID" in the export), e.g. "51012". */
  supplierZoneId: string;
  /** e.g. "ENIGMA_LZ". */
  name: string;
  /** The eSIM sponsor the zone belongs to ("Sponsor" in the export), e.g. "SP05". */
  sponsor: string;
  members: SupplierZoneMember[];
};

/** What the zone commands answer (assumed shape; backend maps the real one, BB-34). */
export type ZoneApiZone = { id: string | number; name: string; sponsor: string; networks: { tadig: string; operator: string; country: string }[] };

export type ZoneSource =
  | { kind: "api"; listZones: () => Promise<ZoneApiZone[]> }
  | { kind: "csv"; fileName: string; text: string };

export class ZonesFileError extends Error {
  readonly code = "ZONES_FILE_INVALID";
}

const REQUIRED = ["LZ ID", "Country", "Operator", "TADIG", "Location zone", "Sponsor"] as const;

function cells(line: string): string[] {
  return [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => (m[2] ?? m[1] ?? "").trim()).slice(0, -1);
}

/** The zones in a supplier portal zones export. Throws ZonesFileError when a column is missing. */
export function parseLocationZonesCsv(text: string): SupplierZone[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = cells(lines[0] ?? "");
  const col = Object.fromEntries(REQUIRED.map((h) => [h, head.indexOf(h)])) as Record<(typeof REQUIRED)[number], number>;
  const missing = REQUIRED.filter((h) => col[h] < 0);
  if (missing.length) throw new ZonesFileError(`This file isn't a supplier zones export: missing ${missing.map((m) => `“${m}”`).join(", ")}.`);
  const zones = new Map<string, SupplierZone>();
  for (const line of lines.slice(1)) {
    const c = cells(line);
    const id = c[col["LZ ID"]] ?? "";
    const tadig = c[col.TADIG] ?? "";
    if (!id || !tadig) continue;
    const z = zones.get(id) ?? { supplierZoneId: id, name: c[col["Location zone"]] || id, sponsor: c[col.Sponsor] ?? "", members: [] };
    if (!z.members.some((m) => m.tadig === tadig)) z.members.push({ country: c[col.Country] ?? "", operator: c[col.Operator] ?? "", tadig });
    zones.set(id, z);
  }
  return [...zones.values()];
}

/** The zone commands' answer in the same shape as the export. */
export function zonesFromApi(rows: ZoneApiZone[]): SupplierZone[] {
  return rows.map((z) => ({
    supplierZoneId: String(z.id),
    name: z.name,
    sponsor: z.sponsor,
    members: z.networks.filter((n, i, all) => n.tadig && all.findIndex((x) => x.tadig === n.tadig) === i).map((n) => ({ country: n.country, operator: n.operator, tadig: n.tadig })),
  }));
}

/** Zones from whichever source is configured. */
export async function loadSupplierZones(source: ZoneSource): Promise<SupplierZone[]> {
  return source.kind === "csv" ? parseLocationZonesCsv(source.text) : zonesFromApi(await source.listZones());
}

/** A zone's networks in our catalogue (by TADIG), and the TADIGs the price list doesn't have. */
export function resolveZoneMembers(zone: SupplierZone, byTadig: ReadonlyMap<string, { id: string }>) {
  const networkIds: string[] = [];
  const missingTadigs: string[] = [];
  for (const m of zone.members) {
    const n = byTadig.get(m.tadig);
    if (!n) missingTadigs.push(m.tadig);
    else if (!networkIds.includes(n.id)) networkIds.push(n.id);
  }
  return { networkIds, missingTadigs };
}
