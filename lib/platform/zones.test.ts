import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOGUE } from "@/lib/demo/catalogue";
import { loadSupplierZones, parseLocationZonesCsv, resolveZoneMembers, ZonesFileError, type ZoneApiZone } from "./zones";

const CSV = readFileSync(join(process.cwd(), "docs/reference/location_zones_list.csv"), "utf8");

describe("supplier zones: zone commands or the portal's zones export, one interface", () => {
  it("reads the three real zones from the export", () => {
    const zones = parseLocationZonesCsv(CSV);
    expect(zones.map((z) => [z.supplierZoneId, z.name])).toEqual([
      ["50382", "TEST_LZ"],
      ["51012", "ENIGMA_LZ"],
      ["79313", "Italy"],
    ]);
    expect(zones.map((z) => z.members.length)).toEqual([401, 364, 4]);
    expect(zones[2]!.members.map((m) => m.tadig).sort()).toEqual(["ITAFM", "ITAOM", "ITASI", "ITAWI"]);
  });

  it("the API answer and the CSV give the same zones", async () => {
    const fromCsv = await loadSupplierZones({ kind: "csv", fileName: "zones.csv", text: CSV });
    const api: ZoneApiZone[] = fromCsv.map((z) => ({ id: Number(z.supplierZoneId), name: z.name, sponsor: z.sponsor, networks: z.members.map((m) => ({ ...m })) }));
    const fromApi = await loadSupplierZones({ kind: "api", listZones: async () => api });
    expect(fromApi).toEqual(fromCsv);
  });

  it("matches members to the catalogue by TADIG and reports the ones the price list lacks", () => {
    const byTadig = new Map(CATALOGUE.networks.flatMap((n) => n.tadigs.map((t) => [t, n] as const)));
    const enigma = parseLocationZonesCsv(CSV).find((z) => z.name === "ENIGMA_LZ")!;
    const r = resolveZoneMembers(enigma, byTadig);
    // the demo catalogue was built through the same path
    expect(r.networkIds).toEqual(CATALOGUE.zones.find((z) => z.id === "lz51012")!.networkIds);
    expect(r.missingTadigs).toHaveLength(2);
  });

  it("refuses a file that isn't a zones export", () => {
    expect(() => parseLocationZonesCsv('"Country","ISO2"\n"Italy","IT"')).toThrow(ZonesFileError);
  });
});
