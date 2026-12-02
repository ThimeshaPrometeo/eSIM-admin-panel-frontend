import { describe, expect, it } from "vitest";
import { countryExtremes, filterBuilderNetworks, priceStats, typicalCost, validateZone, zoneSummary, type ZoneNetworkRow } from "./zone-builder";

const net = (id: string, operator: string, costPerMb: number | null, extra: Partial<ZoneNetworkRow> = {}): ZoneNetworkRow => ({
  id,
  iso2: "IT",
  country: "Italy",
  operator,
  tadigs: [id.toUpperCase()],
  mccMnc: "222-01",
  lte: true,
  nr: true,
  volte: true,
  costPerMb,
  ...extra,
});

// the real Italy zone (LZ 79313), SP05 €/MB
const ITALY = [net("itasi", "TIM Italy", 0.002584), net("itaom", "Vodafone Italy", 0.000762), net("itawi", "Wind Italy", 0.000648, { volte: false }), net("itafm", "Iliad Italy", 0.000428)];

describe("zone price statistics and the default hold", () => {
  it("min / median / max per GB and the spread over priced networks", () => {
    const s = priceStats(ITALY)!;
    expect(s.min).toBeCloseTo(0.000428 * 1024, 6);
    expect(s.median).toBeCloseTo(((0.000648 + 0.000762) / 2) * 1024, 6);
    expect(s.max).toBeCloseTo(0.002584 * 1024, 6);
    expect(s.spread).toBeCloseTo(0.002584 / 0.000428, 6);
    expect(priceStats([net("x", "X", null)])).toBeNull();
  });

  it("a typical package costs data × the median €/MB × (1 + markup), never the dearest network", () => {
    const median = priceStats(ITALY)!.median / 1024;
    expect(typicalCost(ITALY, 30 * 1073741824, 25)).toBe(Math.round(30 * 1024 * median * 1.25 * 100) / 100);
    expect(typicalCost(ITALY, 30 * 1073741824, 25)!).toBeLessThan(30 * 1024 * 0.002584 * 1.25);
    expect(typicalCost([net("x", "X", null)], 1073741824, 25)).toBeNull();
  });

  it("marks the cheapest and the most expensive network per country", () => {
    expect(countryExtremes(ITALY).get("IT")).toEqual({ cheapest: "itafm", dearest: "itasi" });
  });
});

describe("zone builder", () => {
  const ALL = [...ITALY, net("esmo", "Movistar", 0.0009, { iso2: "ES", country: "Spain", nr: false }), net("frnone", "Free", null, { iso2: "FR", country: "France" })];

  it("filters by region search, technology, a €/GB ceiling and unpriced networks", () => {
    expect(filterBuilderNetworks(ALL, { q: "spain" }).map((n) => n.id)).toEqual(["esmo"]);
    expect(filterBuilderNetworks(ALL, { q: "vodafone" }).map((n) => n.id)).toEqual(["itaom"]);
    expect(filterBuilderNetworks(ALL, { tech: "5g" }).map((n) => n.id)).not.toContain("esmo");
    expect(filterBuilderNetworks(ALL, { maxPerGb: 1 }).map((n) => n.id)).not.toContain("itasi");
    expect(filterBuilderNetworks(ALL, { excludeUnpriced: true }).map((n) => n.id)).not.toContain("frnone");
  });

  it("the live summary counts countries, networks, unpriced ones, the price range and a typical sample package", () => {
    const s = zoneSummary(ALL, 5, 25);
    expect(s).toMatchObject({ countries: 3, networks: 6, unpriced: 1, sampleGb: 5 });
    expect(s.stats!.max).toBeCloseTo(0.002584 * 1024, 6);
    expect(s.sampleTypical).toBe(Math.round(5 * s.stats!.median * 1.25 * 100) / 100);
  });

  it("a zone needs a new name and at least one network", () => {
    expect(validateZone({ name: "", networkIds: [] }, [])).toEqual({ name: expect.any(String), networks: expect.any(String) });
    expect(validateZone({ name: "italy", networkIds: ["a"] }, ["Italy"]).name).toMatch(/exists/);
    expect(validateZone({ name: "Italy no TIM", networkIds: ["a"] }, ["Italy"])).toEqual({});
  });
});

