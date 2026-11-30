import { describe, expect, it } from "vitest";
import { changeDirection, filterPriceRows, flattenGroups, formatGbRange, formatMbRange, formatPercentRange, groupByCountry } from "./price-list";
import type { PriceListRow } from "./types";

const row = (id: string, iso2: string, country: string, operator: string, price: number | null, extra: Partial<PriceListRow> = {}): PriceListRow => ({
  id,
  networkId: id,
  sponsor: "SP05",
  iso2,
  country,
  operator,
  tadigs: [`T${id}`],
  mccMnc: `100-${id}`,
  lte: true,
  nr: false,
  volte: false,
  pricePerMb: price,
  costPerMb: price === null ? null : price / 1.25,
  zones: ["Europe"],
  change: null,
  ...extra,
});

const rows = [
  row("1", "IT", "Italy", "TIM", 0.003, { nr: true, change: { oldPricePerMb: 0.0025 } }),
  row("2", "IT", "Italy", "Vodafone", 0.002),
  row("3", "IT", "Italy", "WindTre", null),
  row("4", "AL", "Albania", "One", 0.009, { change: { oldPricePerMb: 0.01 } }),
  row("5", "--", "Satellite networks", "Sat", 0.5),
];

describe("price list grouping", () => {
  it("groups networks by country with the price range of the priced ones", () => {
    const g = groupByCountry(filterPriceRows(rows, { q: "", zone: null, tech: null }).rows);
    expect(g.map((x) => x.country)).toEqual(["Albania", "Italy"]);
    const it = g[1]!;
    expect(it.rows).toHaveLength(3);
    expect(it.priced).toBe(2);
    expect(it.price).toEqual({ min: 0.002, max: 0.003 });
    expect(it.nr).toBe(true);
    expect([it.up, it.down, g[0]!.up, g[0]!.down]).toEqual([1, 0, 0, 1]);
  });

  it("sorts countries by their lowest price, unavailable last", () => {
    const g = groupByCountry(rows.filter((r) => r.iso2 !== "--"), { key: "price", desc: false });
    expect(g.map((x) => x.iso2)).toEqual(["IT", "AL"]);
    expect(g[0]!.rows.map((r) => r.operator)).toEqual(["Vodafone", "TIM", "WindTre"]);
  });

  it("a network search keeps only matching networks and opens their country", () => {
    const f = filterPriceRows(rows, { q: "100-2", zone: null, tech: null });
    expect(f.rows.map((r) => r.id)).toEqual(["2"]);
    expect([...f.open]).toEqual(["IT"]);
    const c = filterPriceRows(rows, { q: "ital", zone: null, tech: "5g" });
    expect(c.rows.map((r) => r.id)).toEqual(["1"]);
    expect(c.open.size).toBe(0);
  });

  it("flattens open countries into their networks", () => {
    const g = groupByCountry(rows.filter((r) => r.iso2 !== "--"));
    const items = flattenGroups(g, (iso2) => iso2 === "IT");
    expect(items.map((i) => i.kind)).toEqual(["country", "country", "network", "network", "network"]);
  });

  it("formats ranges per GB (2 decimals) and per MB (4 significant digits)", () => {
    expect(formatGbRange({ min: 0.002, max: 0.003 })).toBe("€2.05–€3.07");
    expect(formatGbRange({ min: 0.002, max: 0.002 })).toBe("€2.05");
    expect(formatGbRange(null)).toBe("Unavailable");
    expect(formatMbRange({ min: 0.00025843, max: 0.0030667 })).toBe("€0.0002584–€0.003067 per MB");
    expect(formatPercentRange({ min: 20, max: 20.01 })).toBe("20%");
    expect(changeDirection(rows[0]!)).toBe("up");
    expect(changeDirection(rows[3]!)).toBe("down");
    expect(changeDirection(rows[1]!)).toBeNull();
  });
});
