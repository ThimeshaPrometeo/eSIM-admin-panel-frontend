import { describe, expect, it } from "vitest";
import { localizeName, translate } from "./index";
import { IT } from "./messages";

describe("translate", () => {
  it("keeps English as written and fills placeholders", () => {
    expect(translate("en", "Revenue")).toBe("Revenue");
    expect(translate("en", "+{n} more networks", { n: 4 })).toBe("+4 more networks");
  });

  it("gives Italian, falling back to English for anything not translated", () => {
    expect(translate("it", "Revenue")).toBe("Ricavi");
    expect(translate("it", "+{n} more networks", { n: 4 })).toBe("+4 altre reti");
    expect(translate("it", "Some new label")).toBe("Some new label");
  });

  it("every Italian entry keeps the English placeholders", () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [en, it] of Object.entries(IT)) expect(names(it), en).toEqual(names(en));
  });
});

describe("localizeName", () => {
  it("leaves English names alone", () => {
    expect(localizeName("en", "Italy 5 months")).toBe("Italy 5 months");
  });

  it("translates countries and durations, keeping brand words", () => {
    expect(localizeName("it", "Italy 5 months")).toBe("Italia 5 mesi");
    expect(localizeName("it", "6 months Cesare")).toBe("6 mesi Cesare");
    expect(localizeName("it", "Orange 50GB 6 Months")).toBe("Orange 50GB 6 Mesi");
    expect(localizeName("it", "ENIGMA_PLAN")).toBe("ENIGMA_PLAN");
  });
});

describe("message files", () => {
  it("a key in two files has the same Italian in both", async () => {
    const { SOURCES } = await import("./messages");
    const seen = new Map<string, [string, string]>();
    const clashes: string[] = [];
    for (const [file, dict] of Object.entries(SOURCES))
      for (const [en, it] of Object.entries(dict)) {
        const prev = seen.get(en);
        if (prev && prev[1] !== it) clashes.push(`"${en}": ${prev[0]} "${prev[1]}" vs ${file} "${it}"`);
        else seen.set(en, [file, it]);
      }
    expect(clashes).toEqual([]);
  });
});
