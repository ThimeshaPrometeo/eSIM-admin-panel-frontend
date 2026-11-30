import { describe, expect, it } from "vitest";
import { countryExtremes, defaultHold, filterBuilderNetworks, holdSetter, priceStats, reserveAdvice, validateZone, zoneSummary, type ZoneNetworkRow } from "./zone-builder";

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

  it("the most expensive network sets the default hold: data × dearest €/MB × (1 + markup)", () => {
    expect(holdSetter(ITALY)?.operator).toBe("TIM Italy");
    // Italy template: 30 GB at TIM's €0.002584/MB and the 25% default markup
    expect(defaultHold(ITALY, 30 * 1073741824, 25)).toBe(99.23);
    expect(defaultHold([net("x", "X", null)], 1073741824, 25)).toBeNull();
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

  it("the live summary counts countries, networks, unpriced ones, the price range and a sample hold", () => {
    const s = zoneSummary(ALL, 5, 25);
    expect(s).toMatchObject({ countries: 3, networks: 6, unpriced: 1, sampleGb: 5 });
    expect(s.stats!.max).toBeCloseTo(0.002584 * 1024, 6);
    expect(s.sampleHold).toBe(Math.round(5 * 1024 * 0.002584 * 1.25 * 100) / 100);
    // without TIM the hold falls to Movistar's price
    expect(zoneSummary(ALL.filter((n) => n.id !== "itasi"), 5, 25).sampleHold).toBe(Math.round(5 * 1024 * 0.0009 * 1.25 * 100) / 100);
  });

  it("a zone needs a new name and at least one network", () => {
    expect(validateZone({ name: "", networkIds: [] }, [])).toEqual({ name: expect.any(String), networks: expect.any(String) });
    expect(validateZone({ name: "italy", networkIds: ["a"] }, ["Italy"]).name).toMatch(/exists/);
    expect(validateZone({ name: "Italy no TIM", networkIds: ["a"] }, ["Italy"])).toEqual({});
  });
});

describe("reserve per package (zone page)", () => {
  it("the 3 most expensive networks, the median, a sample reserve and what a typical package costs", () => {
    const a = reserveAdvice(ITALY, 5, 25, 3)!;
    expect(a.top.map((n) => n.operator)).toEqual(["TIM Italy", "Vodafone Italy", "Wind Italy"]);
    expect(a.maxPerGb).toBeCloseTo(0.002584 * 1024, 6);
    expect(a.medianPerGb).toBeCloseTo(((0.000648 + 0.000762) / 2) * 1024, 6);
    // 5 GB × TIM's €2.65/GB × 1.25, and 5 GB × the median €0.72/GB × 1.25
    expect(a.sampleReserve).toBe(16.54);
    expect(a.sampleTypical).toBe(4.51);
  });

  it("high when the most expensive price is above threshold × median; suggests a limit just above it", () => {
    const a = reserveAdvice(ITALY, 5, 25, 3)!;
    expect(a.high).toBe(true); // 2.65 > 3 × 0.72
    expect(a.suggestedMaxPerGb).toBe(2.2); // 3 × 0.7219 = 2.166 → €2.20/GB: keeps Vodafone, Wind, Iliad; drops TIM
    expect(filterBuilderNetworks(ITALY, { maxPerGb: a.suggestedMaxPerGb }).map((n) => n.operator)).toEqual(["Vodafone Italy", "Wind Italy", "Iliad Italy"]);
    expect(reserveAdvice(ITALY.filter((n) => n.operator !== "TIM Italy"), 5, 25, 3)!.high).toBe(false);
    expect(reserveAdvice([net("x", "X", null)], 5, 25, 3)).toBeNull();
  });
});
