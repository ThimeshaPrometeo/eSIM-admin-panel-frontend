import { describe, expect, it } from "vitest";
import {
  bulkEligibility,
  currentPackage,
  esimDisplayName,
  groupPackages,
  esimMatches,
  formatSpeed,
  groupReasons,
  isValidSender,
  packageUsageOrder,
  smsInfo,
  SPEED_LIMITS,
  transferBlockers,
  transferRefusal,
  usedFirst,
} from "./esim-rules";
import { effectivePermissions } from "./permissions";
import type { PlanState } from "./status";
import type { EsimPlan, Me } from "./types";

const ICCID = "8937204017123456789";

describe("eSIM display name", () => {
  it("joins customer and label", () => {
    expect(esimDisplayName({ iccid: ICCID, customerName: "Nimal Perera", label: "Italy trip" })).toBe("Nimal Perera · Italy trip");
  });
  it("uses the customer or the label alone", () => {
    expect(esimDisplayName({ iccid: ICCID, customerName: "Nimal Perera", label: null })).toBe("Nimal Perera");
    expect(esimDisplayName({ iccid: ICCID, customerName: null, label: "Company phone 3" })).toBe("Company phone 3");
  });
  it("falls back to the last 4 digits of the ICCID", () => {
    expect(esimDisplayName({ iccid: ICCID, customerName: null, label: null })).toBe("eSIM ••• 6789");
    expect(esimDisplayName({ iccid: ICCID, customerName: "  ", label: "" })).toBe("eSIM ••• 6789");
  });
});

describe("eSIM search", () => {
  const e = { iccid: ICCID, label: "Italy trip", customerName: "Nimal Perera", imsi: "234501234567890", msisdn: "+447700900123", activationCode: "AB12-CD34-EF56-GH78" };
  it("matches label and customer, ignoring case", () => {
    expect(esimMatches("italy", e)).toBe(true);
    expect(esimMatches("NIMAL", e)).toBe(true);
  });
  it("matches the full ICCID or its last digits", () => {
    expect(esimMatches(ICCID, e)).toBe(true);
    expect(esimMatches("6789", e)).toBe(true);
  });
  it("matches IMSI, phone number (with or without + and spaces) and activation code", () => {
    expect(esimMatches("2345012345", e)).toBe(true);
    expect(esimMatches("+44 7700 900123", e)).toBe(true);
    expect(esimMatches("447700900123", e)).toBe(true);
    expect(esimMatches("ab12cd34", e)).toBe(true);
    expect(esimMatches("ab12-cd34", e)).toBe(true);
  });
  it("doesn't match other text", () => {
    expect(esimMatches("spain", e)).toBe(false);
    expect(esimMatches("99999", e)).toBe(false);
  });
});

const plan = (id: string, state: PlanState, extra: Partial<EsimPlan> = {}): EsimPlan =>
  ({
    id,
    orderId: `o-${id}`,
    planId: "t",
    name: id,
    priority: 1,
    renewal: null,
    state,
    activation: "first_use",
    activationDate: null,
    startedAt: null,
    expiresAt: null,
    usedBytes: 0,
    limitBytes: 1,
    hold: { id: "h", amount: "1", used: "0", remaining: "1", status: "active" },
    charges: { estimated: "0", final: "0" },
    createdAt: "2026-11-01T00:00:00Z",
    ...extra,
  }) as EsimPlan;

describe("package sections on the eSIM page", () => {
  it("splits the package in use, the other current ones and the ended ones", () => {
    const g = groupPackages([
      plan("m1", "expired", { expiresAt: "2026-09-30T00:00:00Z" }),
      plan("m3", "active", { startedAt: "2026-11-01T00:00:00Z" }),
      plan("m2", "expired", { expiresAt: "2026-10-31T00:00:00Z" }),
      plan("next", "pending_first_use"),
      plan("waiting", "stopped_no_credit"),
    ]);
    expect(g.current?.id).toBe("m3");
    expect(g.others.map((p) => p.id)).toEqual(["next", "waiting"]);
    expect(g.history.map((p) => p.id)).toEqual(["m2", "m1"]);
  });
  it("has no current package when nothing can carry data", () => {
    const g = groupPackages([plan("w", "stopped_no_credit"), plan("e", "ended")]);
    expect(g.current).toBeNull();
    expect(g.others.map((p) => p.id)).toEqual(["w"]);
    expect(g.history.map((p) => p.id)).toEqual(["e"]);
  });
});

describe("package usage order", () => {
  const plans = [
    plan("ended", "ended", { expiresAt: "2026-10-01T00:00:00Z" }),
    plan("expired-recent", "expired", { expiresAt: "2026-11-10T00:00:00Z" }),
    plan("waiting", "stopped_no_credit", { createdAt: "2026-11-05T00:00:00Z" }),
    plan("blocked", "blocked_by_admin", { createdAt: "2026-11-02T00:00:00Z" }),
    plan("pending", "pending_first_use"),
    plan("active-p2", "active", { priority: 2, startedAt: "2026-11-01T00:00:00Z" }),
    plan("active-p1-late", "active", { priority: 1, startedAt: "2026-11-20T00:00:00Z" }),
    plan("active-p1-early", "active", { priority: 1, startedAt: "2026-11-03T00:00:00Z" }),
  ];
  it("puts active first (priority, then start), then pending, then waiting/blocked, then ended", () => {
    expect(packageUsageOrder(plans).map((p) => p.id)).toEqual(["active-p1-early", "active-p1-late", "active-p2", "pending", "blocked", "waiting", "expired-recent", "ended"]);
  });
  it("marks the first package 'Used first' only when it can carry data", () => {
    expect(usedFirst(plans)?.id).toBe("active-p1-early");
    expect(usedFirst([plan("p", "pending_first_use"), plan("w", "stopped_no_credit")])?.id).toBe("p");
    expect(usedFirst([plan("w", "stopped_no_credit"), plan("e", "ended")])).toBeNull();
  });
  it("the list's current package follows the same rule, else the newest", () => {
    expect(currentPackage(plans)?.id).toBe("active-p1-early");
    expect(currentPackage([plan("old", "ended", { createdAt: "2026-01-01T00:00:00Z" }), plan("new", "expired", { createdAt: "2026-06-01T00:00:00Z" })])?.id).toBe("new");
  });
});

const me = (role: Me["role"]): Pick<Me, "role" | "permissions"> => ({
  role,
  permissions:
    role === "staff"
      ? effectivePermissions({ role, grants: { esims: "manage", sell_esim: "manage" } })
      : role === "assistant"
        ? effectivePermissions({ role, grants: { esims: "manage" }, reseller: effectivePermissions({ role: "reseller" }) })
        : effectivePermissions({ role }),
});

describe("bulk action eligibility", () => {
  const base = { iccid: ICCID, sponsor: "SP05" as const, customerName: null, label: null };
  const esims = [
    { ...base, id: "a", status: "ACTIVE" as const, suspendedBy: null },
    { ...base, id: "b", status: "SUSPENDED" as const, suspendedBy: "reseller" as const },
    { ...base, id: "c", status: "SUSPENDED" as const, suspendedBy: "admin" as const },
    { ...base, id: "d", status: "SUSPENDED" as const, suspendedBy: "rule" as const },
    { ...base, id: "e", status: "END_OF_LIFE" as const, suspendedBy: null },
    { ...base, id: "f", status: "ACTIVE" as const, suspendedBy: null, sponsor: "SP06" as const },
  ];
  it("suspends only active eSIMs; end of life and already suspended are skipped", () => {
    const r = bulkEligibility(me("reseller"), esims, "suspend");
    expect(r.eligible.map((e) => e.id)).toEqual(["a", "f"]);
    expect(groupReasons(r.skipped)).toEqual([
      { reason: "Already suspended", count: 3 },
      { reason: "End of life", count: 1 },
    ]);
  });
  it("resellers and assistants reactivate only their own suspensions", () => {
    for (const role of ["reseller", "assistant"] as const) {
      const r = bulkEligibility(me(role), esims, "reactivate");
      expect(r.eligible.map((e) => e.id)).toEqual(["b"]);
      expect(r.skipped.find((s) => s.esim.id === "d")?.reason).toMatch(/alert rule/);
      expect(r.skipped.find((s) => s.esim.id === "c")?.reason).toMatch(/administrator/);
    }
  });
  it("admins and staff reactivate any suspension", () => {
    expect(bulkEligibility(me("admin"), esims, "reactivate").eligible.map((e) => e.id)).toEqual(["b", "c", "d"]);
    expect(bulkEligibility(me("staff"), esims, "reactivate").eligible.map((e) => e.id)).toEqual(["b", "c", "d"]);
  });
  it("assigns a template only to eSIMs of its sponsor", () => {
    const r = bulkEligibility(me("admin"), esims, "assign", { sponsor: "SP05" });
    expect(r.eligible.map((e) => e.id)).toEqual(["a", "b", "c", "d"]);
    expect(r.skipped.map((s) => s.reason)).toEqual(["End of life", "This is an SP06 eSIM; the template is SP05"]);
  });
  it("without the module permission nothing is eligible", () => {
    const viewer = { role: "staff" as const, permissions: effectivePermissions({ role: "staff", grants: { esims: "view" } }) };
    expect(bulkEligibility(viewer, esims, "suspend").eligible).toHaveLength(0);
    expect(bulkEligibility(viewer, esims, "assign", { sponsor: "SP05" }).eligible).toHaveLength(0);
  });
});

describe("transfer rules", () => {
  it("is blocked by active, not started, stopped (no credit), blocked and renewing packages", () => {
    const plans = [
      plan("a", "active"),
      plan("p", "pending_first_use"),
      plan("w", "stopped_no_credit"),
      plan("b", "blocked_by_admin"),
      plan("r", "expired", { renewal: { id: "rn", index: 2, total: 6, period: "monthly", status: "running", nextOn: "2026-12-01", canControl: true } }),
      plan("done", "ended"),
      plan("stopped", "expired", { renewal: { id: "rn2", index: 2, total: 6, period: "monthly", status: "stopped", nextOn: null, canControl: true } }),
    ];
    expect(transferBlockers(plans).map((b) => [b.plan.id, b.reason])).toEqual([
      ["a", "Active"],
      ["p", "Not started yet (its usage goes to the current owner's credit)"],
      ["w", "Stopped: no credit"],
      ["b", "Blocked"],
      ["r", "Renewals still running"],
    ]);
  });
  it("allows an eSIM whose packages have all ended, to another owner", () => {
    const e = { status: "ACTIVE" as const, resellerId: "r1", plans: [plan("x", "ended"), plan("y", "expired")] };
    expect(transferRefusal(e, "r2")).toBeNull();
    expect(transferRefusal(e, null)).toBeNull();
    expect(transferRefusal(e, "r1")).toMatch(/already belongs/);
    expect(transferRefusal({ ...e, resellerId: null }, null)).toMatch(/already a direct sale/);
    expect(transferRefusal({ ...e, status: "END_OF_LIFE" }, "r2")).toMatch(/end of life/);
    expect(transferRefusal({ ...e, plans: [plan("Italy 3GB", "active")] }, "r2")).toMatch(/Italy 3GB \(active\)/);
  });
});

describe("support tools", () => {
  it("offers the listed speeds and Unlimited", () => {
    expect(SPEED_LIMITS.map(formatSpeed)).toEqual([
      "32 kbit/s", "64 kbit/s", "128 kbit/s", "256 kbit/s", "384 kbit/s", "512 kbit/s",
      "1 Mbit/s", "2 Mbit/s", "3 Mbit/s", "5 Mbit/s", "7.5 Mbit/s", "10 Mbit/s", "20 Mbit/s", "50 Mbit/s", "100 Mbit/s", "Unlimited",
    ]);
  });
  it("counts 160 GSM characters, or 70 with special characters or emoji", () => {
    expect(smsInfo("Hello").limit).toBe(160);
    expect(smsInfo("a".repeat(160)).over).toBe(false);
    expect(smsInfo("a".repeat(161)).over).toBe(true);
    expect(smsInfo("€").length).toBe(2);
    expect(smsInfo("Hi 👋").limit).toBe(70);
    expect(smsInfo("Ça va? ę").encoding).toBe("unicode");
  });
  it("accepts an alphanumeric sender of up to 11 characters", () => {
    expect(isValidSender("Support")).toBe(true);
    expect(isValidSender("LankaRoam24")).toBe(true);
    expect(isValidSender("TooLongSender")).toBe(false);
    expect(isValidSender("12345")).toBe(false);
    expect(isValidSender("Hi!")).toBe(false);
  });
});
