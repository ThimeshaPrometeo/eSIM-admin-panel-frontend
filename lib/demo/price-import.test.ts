import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { demoFinance } from "@/lib/api/finance.demo";
import { NETWORK_BY_ID } from "./catalogue";
import { costAt } from "./rating";
import { diffPriceList, parsePriceListCsv } from "./price-import";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const REFERENCE = readFileSync(join(process.cwd(), "docs/reference/PriceList.csv"), "utf8");

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
  db().session = { userId: "u-admin", pendingMfaUserId: null };
});

/** The reference file with one network's €/MB replaced. */
function withPrice(mccMnc: string, operator: RegExp, price: string) {
  return REFERENCE.split("\n")
    .map((line) => (line.includes(`"${mccMnc}"`) && operator.test(line) ? line.replace(/^((?:"[^"]*"|[^,]*),){6}"[^"]*"/, (m) => m.replace(/"[^"]*"$/, `"${price}"`)) : line))
    .join("\n");
}

describe("supplier price list import", () => {
  it("the reference file matches the demo catalogue: nothing to change", () => {
    const p = diffPriceList(parsePriceListCsv(REFERENCE), "PriceList.csv", "t");
    expect(p.networks).toBe(NETWORK_BY_ID.size);
    expect([p.added, p.removed, p.up, p.down, p.nowPriced, p.nowUnpriced].map((x) => x.length)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("finds rises, falls, added and removed networks", () => {
    const tim = [...NETWORK_BY_ID.values()].find((n) => n.iso2 === "IT" && /TIM/.test(n.operator) && n.costPerMb)!;
    let text = withPrice(tim.mccMnc, /TIM/, (tim.costPerMb! * 1.1).toFixed(6));
    const lines = text.split("\n");
    const dropped = lines.find((l) => l.startsWith('"Albania"'))!;
    text = [...lines.filter((l) => l !== dropped), '"Atlantis",999,"xa","Atlantis Mobile","XAAAA","999-01","0.001000","0","0","0",true,false,false,true,true'].join("\n");
    const p = diffPriceList(parsePriceListCsv(text), "edited.csv", "t");
    expect(p.up.map((x) => x.networkId)).toEqual([tim.id]);
    expect(p.up[0]!.deltaPercent).toBeCloseTo(10, 0);
    expect(p.added.map((x) => x.operator)).toEqual(["Atlantis Mobile"]);
    expect(p.removed).toHaveLength(1);
    expect(p.down).toHaveLength(0);
  });

  it("rejects a file without the price list columns", () => {
    expect(() => parsePriceListCsv("name,price\nfoo,1")).toThrow(/missing/);
  });

  it("applying a change adds a version, moves today's price and keeps past rates", async () => {
    const tim = [...NETWORK_BY_ID.values()].find((n) => n.iso2 === "IT" && /TIM/.test(n.operator) && n.costPerMb)!;
    const before = tim.costPerMb!;
    const yesterday = await demoCatalogue.getCurrentPriceList({ resellerId: "r1" });
    const preview = await demoCatalogue.previewPriceListImport({ name: "edited.csv", text: withPrice(tim.mccMnc, /TIM/, (before * 0.8).toFixed(6)) });
    expect(preview.down).toHaveLength(1);
    const r = await demoCatalogue.applyPriceListImport(preview.token);
    expect(r).toMatchObject({ version: 15, applied: 1, skipped: 0 });
    expect(NETWORK_BY_ID.get(tim.id)!.costPerMb).toBeCloseTo(before * 0.8, 6);
    expect(costAt(db(), tim.id, "2026-11-10")).toBe(before);

    const list = await demoCatalogue.getCurrentPriceList({ resellerId: "r1" });
    expect(list.latestUpdate).toMatchObject({ version: 15, rises: 0, falls: 1 });
    const row = list.rows.find((x) => x.id === tim.id)!;
    expect(row.change!.oldPricePerMb).toBeCloseTo(yesterday.rows.find((x) => x.id === tim.id)!.pricePerMb!, 9);
    const sim = (await demoFinance.simulate({ resellerId: "r1", networkId: tim.id, bytes: 1024 ** 3 })).lines[0]!;
    expect(sim.price).toBeCloseTo(row.pricePerMb! * 1024, 9);

    // a reset demo starts from the reference prices again
    __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
    expect(NETWORK_BY_ID.get(tim.id)!.costPerMb).toBe(before);
  });
});
