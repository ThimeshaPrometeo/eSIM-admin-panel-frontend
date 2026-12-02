import { describe, expect, it } from "vitest";
import { formatTimes, median, rankTop, topEsimStatus, unusualUsage } from "./top-esims";

const GB = 1024 ** 3;

describe("median", () => {
  it("odd, even and empty", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe("rankTop", () => {
  const rows = [
    { name: "B", bytes: 5 * GB, cost: 10 },
    { name: "A", bytes: 9 * GB, cost: 4 },
    { name: "C", bytes: 9 * GB, cost: 4 },
    { name: "D", bytes: 0, cost: 0 },
    ...Array.from({ length: 12 }, (_, i) => ({ name: `x${i}`, bytes: (i + 1) * 1e6, cost: 0.1 })),
  ];
  it("ranks by the value, largest first, top 10 only, zero left out", () => {
    const byData = rankTop(rows, (r) => r.bytes);
    expect(byData).toHaveLength(10);
    expect(byData.map((r) => r.name).slice(0, 3)).toEqual(["A", "C", "B"]);
    expect(byData.some((r) => r.name === "D")).toBe(false);
  });
  it("cost ranking breaks ties on data, then name", () => {
    const byCost = rankTop(rows, (r) => r.cost, 3);
    expect(byCost.map((r) => r.name)).toEqual(["B", "A", "C"]);
  });
});

describe("unusualUsage", () => {
  const peers = (planId: string, gbs: number[]) => gbs.map((g, i) => ({ esimId: `${planId}-${i}`, planId, bytes: g * GB }));

  it("flags more than 3× the template's median, not exactly 3×", () => {
    // median of [2, 2, 3, 4, 13] = 3: 13 GB is 4.3×; 9 GB would be exactly 3× (not flagged)
    const rows = [...peers("t1", [2, 2, 3, 4, 13]), ...peers("t2", [3, 3, 9])];
    const u = unusualUsage(rows, 3);
    expect([...u.keys()]).toEqual(["t1-4"]);
    expect(u.get("t1-4")!.times).toBeCloseTo(13 / 3, 5);
    expect(u.get("t1-4")!.medianBytes).toBe(3 * GB);
    expect(u.get("t1-4")!.peers).toBe(5);
  });

  it("compares only eSIMs on the same template", () => {
    // 10 GB is ordinary on t-big (median 10) and unusual on t-small (median 1)
    const rows = [...peers("t-big", [9, 10, 11]), ...peers("t-small", [1, 1, 1]), { esimId: "e", planId: "t-small", bytes: 10 * GB }];
    const u = unusualUsage(rows, 3);
    expect([...u.keys()]).toEqual(["e"]);
  });

  it("follows the setting's multiple", () => {
    const rows = peers("t1", [2, 2, 2, 7]);
    expect(unusualUsage(rows, 3).size).toBe(1);
    expect(unusualUsage(rows, 4).size).toBe(0);
  });

  it("needs at least 3 eSIMs on the template", () => {
    expect(unusualUsage(peers("t1", [1, 10]), 3).size).toBe(0);
  });

  it("an eSIM on two templates keeps its most unusual one", () => {
    const rows = [...peers("a", [1, 1, 1]), ...peers("b", [1, 1, 1]), { esimId: "e", planId: "a", bytes: 4 * GB }, { esimId: "e", planId: "b", bytes: 8 * GB }];
    expect(unusualUsage(rows, 3).get("e")!.planId).toBe("b");
  });
});

describe("topEsimStatus", () => {
  it("suspended first, then active, stopped (no credit), blocked, inactive", () => {
    expect(topEsimStatus("SUSPENDED", ["active"])).toBe("suspended");
    expect(topEsimStatus("ACTIVE", ["stopped_no_credit", "active"])).toBe("active");
    expect(topEsimStatus("ACTIVE", ["expired", "blocked_by_admin"])).toBe("blocked");
    expect(topEsimStatus("ACTIVE", ["stopped_no_credit", "ended"])).toBe("stopped");
    expect(topEsimStatus("ACTIVE", ["expired"])).toBe("inactive");
    expect(topEsimStatus("END_OF_LIFE", ["active"])).toBe("inactive");
  });
});

it("formatTimes", () => {
  expect(formatTimes(3.46)).toBe("3.5");
  expect(formatTimes(12.4)).toBe("12");
});
