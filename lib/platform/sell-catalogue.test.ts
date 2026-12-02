import { describe, expect, it } from "vitest";
import { matchesFilters, recurringWords, sortTemplates } from "./sell-catalogue";
import { BYTES } from "./units";

const GB = BYTES.GB;
const item = (name: string, gb: number, days: number, perGb: number | null, recurring: Parameters<typeof recurringWords>[0] = null) => ({
  name,
  dataBytes: gb * GB,
  validityDays: days,
  recurring,
  expected: perGb === null ? null : { iso2: "IT", perGb: { min: perGb * 0.8, typical: perGb, max: perGb * 1.3 }, cost: String(gb * perGb) },
});

describe("sell list wording", () => {
  it("says recurring in plain words", () => {
    expect(recurringWords(null)).toBe("one package");
    expect(recurringWords({ period: "monthly", every: 1, renewals: 7, carryOver: false })).toBe("renews monthly × 7");
    expect(recurringWords({ period: "monthly", every: 1, renewals: null, carryOver: false })).toBe("monthly until stopped");
    expect(recurringWords({ period: "weekly", every: 2, renewals: 4, carryOver: false })).toBe("renews every 2 weeks × 4");
  });
});

describe("sell list filters", () => {
  const list = [item("a", 3, 7, 1), item("b", 5, 15, 1), item("c", 10, 30, 1), item("d", 20, 31, 1), item("e", 50, 90, 1, { period: "monthly", every: 1, renewals: 6, carryOver: false })];
  const names = (f: Parameters<typeof matchesFilters>[1]) => list.filter((p) => matchesFilters(p, f)).map((p) => p.name);
  it("data: up to 5 GB, 5–20 GB, 20 GB+", () => {
    expect(names({ data: "le5" })).toEqual(["a", "b"]);
    expect(names({ data: "5to20" })).toEqual(["c"]);
    expect(names({ data: "ge20" })).toEqual(["d", "e"]);
  });
  it("duration: up to 15 days, 16–31 days, longer", () => {
    expect(names({ duration: "le15" })).toEqual(["a", "b"]);
    expect(names({ duration: "16to31" })).toEqual(["c", "d"]);
    expect(names({ duration: "gt31" })).toEqual(["e"]);
  });
  it("type, and filters combine", () => {
    expect(names({ type: "recurring" })).toEqual(["e"]);
    expect(names({ type: "one_off", data: "ge20" })).toEqual(["d"]);
    expect(names({})).toHaveLength(5);
  });
});

describe("sell list sort", () => {
  const list = [item("dear", 10, 30, 4), item("cheap", 3, 7, 2), item("cheap-big", 20, 30, 2), item("unpriced", 50, 90, null)];
  it("best value: lowest expected cost per GB first, unpriced last", () => {
    expect(sortTemplates(list, "value").map((p) => p.name)).toEqual(["cheap", "cheap-big", "dear", "unpriced"]);
  });
  it("most data and longest validity", () => {
    expect(sortTemplates(list, "data").map((p) => p.name)).toEqual(["unpriced", "cheap-big", "dear", "cheap"]);
    expect(sortTemplates(list, "validity").map((p) => p.name)).toEqual(["unpriced", "cheap-big", "dear", "cheap"]);
  });
});
