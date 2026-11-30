import { describe, expect, it } from "vitest";
import {
  EMPTY_TEMPLATE,
  GB_BYTES,
  changeImpact,
  commitment,
  editWarnings,
  isSellable,
  simulateSeries,
  statusChange,
  totalCommitment,
  formatSpeed,
  gbToBytes,
  recurringShort,
  recurringSummary,
  stepOf,
  toTemplateInput,
  validateTemplate,
  type TemplateFormValues,
} from "./template-form";

const ZONES = [
  { id: "lz79313", sponsor: "SP05" as const },
  { id: "z-orange", sponsor: "SP06" as const },
];
const valid: TemplateFormValues = { ...EMPTY_TEMPLATE, name: "Italy 5 months", sponsor: "SP05", zoneId: "lz79313", validityDays: "31", dataGb: "10" };
const errs = (patch: Partial<TemplateFormValues>) => validateTemplate({ ...valid, ...patch }, ZONES);

describe("package template wizard: validation (same for steps and 'Show all fields')", () => {
  it("a complete form has no errors", () => {
    expect(validateTemplate(valid, ZONES)).toEqual({});
  });

  it("requires name, sponsor, zone, validity and data", () => {
    const e = validateTemplate(EMPTY_TEMPLATE, ZONES);
    expect(Object.keys(e).sort()).toEqual(["dataGb", "name", "sponsor", "validityDays", "zoneId"]);
    expect([stepOf("name"), stepOf("zoneId"), stepOf("dataGb"), stepOf("thresholds.2.kbps"), stepOf("renewals"), stepOf("holdOverride")]).toEqual(["general", "general", "traffic", "throttling", "recurring", "review"]);
  });

  it("the zone must belong to the chosen sponsor; cost is optional but not negative", () => {
    expect(errs({ zoneId: "z-orange" }).zoneId).toMatch(/SP05/);
    expect(errs({ costEur: "" })).toEqual({});
    expect(errs({ costEur: "-3" }).costEur).toBeTruthy();
    expect(errs({ validityDays: "0" }).validityDays).toBeTruthy();
    expect(errs({ dataGb: "0" }).dataGb).toBeTruthy();
  });

  it("throttling: each % needs its limit and vice versa, thresholds rise, at most 4, and a fallback is required", () => {
    const on = { throttlingOn: true, onFail: "keep" as const };
    expect(errs({ ...on, thresholds: [{ percent: "80", kbps: "512" }] })).toEqual({});
    expect(errs({ ...on, thresholds: [{ percent: "80", kbps: "" }] })["thresholds.0.kbps"]).toBeTruthy();
    expect(errs({ ...on, thresholds: [{ percent: "", kbps: "512" }] })["thresholds.0.percent"]).toBeTruthy();
    expect(errs({ ...on, thresholds: [{ percent: "80", kbps: "512" }, { percent: "60", kbps: "256" }] })["thresholds.1.percent"]).toMatch(/rise/);
    expect(errs({ ...on, thresholds: [{ percent: "80", kbps: "500" }] })["thresholds.0.kbps"]).toBeTruthy();
    expect(errs({ ...on, thresholds: Array.from({ length: 5 }, (_, i) => ({ percent: String(10 + i * 10), kbps: "512" })) }).thresholds).toBeTruthy();
    expect(errs({ throttlingOn: true, onFail: "", thresholds: [{ percent: "80", kbps: "512" }] }).onFail).toBeTruthy();
    expect(errs({ throttlingOn: true, onFail: "keep", thresholds: [{ percent: "", kbps: "" }] })["thresholds.0.percent"]).toBeTruthy();
  });

  it("recurring: renews until stopped only monthly; every N periods ≥ 1", () => {
    expect(errs({ recurringOn: true, period: "monthly", renewals: "" })).toEqual({});
    expect(errs({ recurringOn: true, period: "weekly", renewals: "" }).renewals).toBeTruthy();
    expect(errs({ recurringOn: true, period: "weekly", renewals: "4" })).toEqual({});
    expect(errs({ recurringOn: true, every: "0" }).every).toBeTruthy();
    expect(errs({ recurringOn: true, renewals: "0" }).renewals).toBeTruthy();
  });

  it("review: hold override above €0, and at least one reseller when not all", () => {
    expect(errs({ holdOverrideOn: true, holdOverride: "" }).holdOverride).toBeTruthy();
    expect(errs({ resellers: [] }).resellers).toBeTruthy();
    expect(errs({ resellers: ["r3"] })).toEqual({});
  });
});

describe("package template values", () => {
  it("GB to bytes with 1 GB = 1,073,741,824 bytes", () => {
    expect(GB_BYTES).toBe(1073741824);
    expect(gbToBytes(5)).toBe(5368709120);
    expect(gbToBytes(0.5)).toBe(536870912);
    expect(toTemplateInput({ ...valid, dataGb: "2,5" }).dataBytes).toBe(2684354560);
  });

  it("builds the API input (data only, throttling and recurring only when on)", () => {
    const input = toTemplateInput({ ...valid, costEur: "45", throttlingOn: true, onFail: "block", thresholds: [{ percent: "80", kbps: "1024" }, { percent: "", kbps: "" }], recurringOn: true, renewals: "5", resellers: ["r3"] });
    expect(input).toMatchObject({ sponsor: "SP05", costEur: 45, validityDays: 31, throttling: { thresholds: [{ percent: 80, kbps: 1024 }], onFail: "block" }, recurring: { period: "monthly", every: 1, renewals: 5, carryOver: false }, status: "available", priority: 1, allowedResellerIds: ["r3"] });
    expect(toTemplateInput(valid)).toMatchObject({ throttling: null, recurring: null, holdOverride: null, allowedResellerIds: null, costEur: null });
  });

  it("speaks the supplier's speeds and renewals plainly", () => {
    expect([formatSpeed(512), formatSpeed(1024), formatSpeed(7680), formatSpeed(102400)]).toEqual(["512 kbit/s", "1 Mbit/s", "7.5 Mbit/s", "100 Mbit/s"]);
    const six = { period: "monthly" as const, every: 1, renewals: 6, carryOver: true };
    expect(recurringShort(six)).toBe("Monthly x 6");
    expect(recurringShort(null)).toBe("-");
    expect(recurringShort({ ...six, renewals: null })).toBe("Monthly, until stopped");
    expect(recurringSummary(six)).toBe("Renews monthly, 6 times; unused data is carried over.");
    expect(commitment(six, "5 GB")).toBe("6 x 5 GB, renews monthly");
  });

  it("warns about the supplier's rules when editing", () => {
    const before = toTemplateInput({ ...valid, recurringOn: true, renewals: "5" });
    expect(editWarnings(before, { ...before, hotspot: false })).toEqual(["Hotspot changes apply to all existing packages at the next charging cycle."]);
    expect(editWarnings(before, { ...before, recurring: { ...before.recurring!, renewals: 6 } })[0]).toMatch(/only affects new packages/);
    expect(editWarnings(before, { ...before, recurring: null })[0]).toMatch(/stops future renewals for everyone/);
  });
});

describe("template lifecycle: Draft, Available, Retired (nothing is deleted)", () => {
  it("Draft → Available, Available ↔ Retired; a sold template can't go back to Draft; a draft isn't retired", () => {
    expect(statusChange("draft", "available", 0)).toMatchObject({ allowed: true });
    expect(statusChange("available", "retired", 42)).toMatchObject({ allowed: true, effect: expect.stringMatching(/keep working/) });
    expect(statusChange("retired", "available", 42)).toMatchObject({ allowed: true });
    expect(statusChange("available", "draft", 3)).toMatchObject({ allowed: false, reason: expect.stringMatching(/Retire it instead/) });
    expect(statusChange("available", "draft", 0)).toMatchObject({ allowed: true });
    expect(statusChange("draft", "retired", 0)).toMatchObject({ allowed: false });
    expect(statusChange("retired", "retired", 0)).toMatchObject({ allowed: false });
    expect([isSellable("draft"), isSellable("available"), isSellable("retired")]).toEqual([false, true, false]);
  });

  it("priority is required, a whole number from 1; the wizard creates a Draft or an Available template", () => {
    expect(errs({ priority: "" }).priority).toBeTruthy();
    expect(errs({ priority: "0" }).priority).toBeTruthy();
    expect(errs({ priority: "1.5" }).priority).toBeTruthy();
    expect(stepOf("priority")).toBe("general");
    expect(toTemplateInput({ ...valid, status: "draft", priority: "2" })).toMatchObject({ status: "draft", priority: 2 });
  });
});

describe("impact shown before saving a change", () => {
  const base = toTemplateInput({ ...valid, recurringOn: true, renewals: "7", dataGb: "30" });
  const reach = { activePackages: 42, runningSeries: 42, resellers: 3 };

  it("most fields apply to new packages only; nothing changed, nothing shown", () => {
    expect(changeImpact(base, base, reach)).toEqual([]);
    expect(changeImpact(base, { ...base, dataBytes: base.dataBytes * 2 }, reach)).toEqual(["Applies to new packages only. Packages already assigned keep what they have."]);
    expect(changeImpact(base, { ...base, priority: 2 }, reach)[0]).toMatch(/new packages only/);
  });

  it("hotspot reaches live packages at their next charging cycle", () => {
    expect(changeImpact(base, { ...base, hotspot: false }, reach)).toContain("Hotspot change applies to 42 active packages at their next charging cycle.");
  });

  it("turning recurring off stops future renewals, with who it reaches", () => {
    expect(changeImpact(base, { ...base, recurring: null }, reach)).toContain("Turning recurring off stops future renewals for 42 eSIMs across 3 resellers.");
  });
});

describe("recurring: commitment and simulation", () => {
  const seven = { period: "monthly" as const, every: 1, renewals: 7, carryOver: false };

  it("total commitment: '7 x 30 GB = 210 GB over about 7 months'", () => {
    expect(totalCommitment(seven, 30 * GB_BYTES, 31)).toBe("7 x 30 GB = 210 GB over about 7 months");
    expect(totalCommitment({ ...seven, renewals: null }, 30 * GB_BYTES, 31)).toBe("30 GB a month until stopped");
    expect(totalCommitment(null, 20 * GB_BYTES, 65)).toBe("20 GB, one package");
  });

  it("simulate: each renewal's date (a month = the 31-day validity) and its hold", () => {
    const sim = simulateSeries(seven, 31, "2026-12-01", 99.23);
    expect(sim).toHaveLength(7);
    expect(sim[0]).toEqual({ index: 1, startsOn: "2026-12-01", hold: 99.23, label: "Month 1 of 7" });
    expect(sim[1]!.startsOn).toBe("2027-01-01");
    expect(sim[6]).toMatchObject({ startsOn: "2027-06-05", label: "Month 7 of 7" });
    expect(simulateSeries({ ...seven, renewals: null }, 31, "2026-12-01", 10, 12)).toHaveLength(12);
  });
});
