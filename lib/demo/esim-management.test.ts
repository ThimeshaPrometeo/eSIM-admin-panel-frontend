import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoEsims } from "@/lib/api/esims.demo";
import { demoOperations } from "@/lib/api/operations.demo";
import { addDays } from "@/lib/platform/dates";
import { esimView, planState } from "./derive";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const NOW = new Date("2026-11-23T06:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  __setLatency(false);
  __setState(createSeed(NOW));
  db().session = { userId: "u-admin", pendingMfaUserId: null };
});
const as = (userId: string) => (db().session = { userId, pendingMfaUserId: null });

/** An eSIM of a reseller whose packages have all ended (transferable). */
function endedEsim(resellerId: string) {
  const s = db();
  const e = s.esims.find((x) => x.resellerId === resellerId && x.status !== "END_OF_LIFE" && s.packages.some((p) => p.esimId === x.id && s.usage[p.id]) && s.packages.filter((p) => p.esimId === x.id).every((p) => ["expired", "ended"].includes(planState(s, p))) && !s.renewals.some((r) => r.esimId === x.id && r.status === "running"));
  if (!e) throw new Error("no ended eSIM in the seed");
  return e;
}

describe("eSIM label, customer and device", () => {
  it("search finds an eSIM by label, last ICCID digits, IMSI and activation code", async () => {
    const e = db().esims.find((x) => x.resellerId === "r1")!;
    await demoEsims.setEsimLabel(e.id, "Unique trip label");
    for (const q of ["unique trip", e.iccid.slice(-5), e.imsi!.slice(0, 10), e.activationCode.toLowerCase()]) {
      const r = await demoEsims.listEsims({ q });
      expect(r.data.map((x) => x.id), q).toContain(e.id);
    }
  });

  it("label and customer changes are audit-logged and on the timeline", async () => {
    const s = db();
    const e = s.esims.find((x) => x.resellerId === "r1" && x.customerId)!;
    const other = s.customers.find((c) => c.resellerId === "r1" && c.id !== e.customerId)!;
    await demoEsims.setEsimLabel(e.id, "Company phone 3");
    await demoEsims.setEsimCustomer(e.id, other.id);
    expect(s.audit.slice(0, 2).map((a) => a.action)).toEqual(["esim.customer_changed", "esim.label_changed"]);
    const activity = await demoEsims.getEsimActivity(e.id);
    expect(activity.map((a) => a.title)).toEqual(expect.arrayContaining([`Customer set to ${other.name}`, 'Label set to "Company phone 3"']));
    expect((await demoEsims.getEsim(e.id)).label).toBe("Company phone 3");
  });

  it("refuses a customer from another reseller", async () => {
    const s = db();
    const e = s.esims.find((x) => x.resellerId === "r1")!;
    const foreign = s.customers.find((c) => c.resellerId !== "r1")!;
    await expect(demoEsims.setEsimCustomer(e.id, foreign.id)).rejects.toMatchObject({ status: 404 });
  });

  it("shows EID and IMEI masked; revealing one is audit-logged", async () => {
    const e = db().esims.find((x) => x.eid && x.imei)!;
    const d = await demoEsims.getEsim(e.id);
    expect(d.device).toEqual({ eidLast4: e.eid!.slice(-4), imeiLast4: e.imei!.slice(-4) });
    expect(JSON.stringify(d)).not.toContain(e.eid!);
    expect(await demoEsims.revealDeviceId(e.id, "eid")).toBe(e.eid);
    expect(db().audit[0]).toMatchObject({ action: "esim.device_id_viewed", entityId: e.id });
    const fresh = db().esims.find((x) => x.installStatus === "not_installed")!;
    expect((await demoEsims.getEsim(fresh.id)).device).toEqual({ eidLast4: null, imeiLast4: null });
  });

  it("last seen is the country and network of the latest usage", async () => {
    const r = await demoEsims.listEsims({});
    const used = r.data.find((x) => x.lastActivityAt)!;
    expect(used.lastSeen).toMatchObject({ iso2: expect.any(String), country: expect.any(String), operator: expect.any(String) });
    expect(r.data.find((x) => !x.plans.some((p) => p.usedBytes > 0))?.lastSeen ?? null).toBeNull();
  });
});

describe("transfer", () => {
  it("is admin only", async () => {
    const e = endedEsim("r1");
    as("u-support");
    await expect(demoEsims.transferEsim(e.id, { toResellerId: "r2", customerId: null, reason: "Moved" })).rejects.toMatchObject({ status: 403 });
  });

  it("is refused while a package is running", async () => {
    const s = db();
    const e = s.esims.find((x) => x.resellerId === "r1" && s.packages.some((p) => p.esimId === x.id && planState(s, p) === "active"))!;
    await expect(demoEsims.transferEsim(e.id, { toResellerId: "r2", customerId: null, reason: "Moved" })).rejects.toMatchObject({ status: 409, code: "TRANSFER_REFUSED" });
  });

  it("moves the eSIM, keeps its history, and leaves past usage under the previous owner", async () => {
    const s = db();
    const e = endedEsim("r1");
    const from = addDays(s.seededOn, -89);
    const before = await demoOperations.getUsageReport({ from, to: s.seededOn, granularity: "day" }, { resellerId: "r1" });
    const row = before.rows.find((r) => r.esimId === e.id);
    const target = s.customers.find((c) => c.resellerId === "r2")!;
    await demoEsims.transferEsim(e.id, { toResellerId: "r2", customerId: target.id, reason: "Reseller took over the customer" });
    expect(e.resellerId).toBe("r2");
    expect(e.customerId).toBe(target.id);
    expect(s.audit[0]).toMatchObject({ action: "esim.transferred", resellerId: "r2" });
    const after = await demoOperations.getUsageReport({ from, to: s.seededOn, granularity: "day" }, { resellerId: "r1" });
    expect(after.totals.charge).toBeCloseTo(before.totals.charge, 2);
    if (row) expect(after.rows.find((r) => r.esimId === e.id)?.bytes).toBe(row.bytes);
    // the new owner sees it, with its history; the old owner no longer does
    as("u-r2");
    expect((await demoEsims.getEsim(e.id)).iccid).toBe(e.iccid);
    expect((await demoEsims.getEsimActivity(e.id)).some((a) => a.title.startsWith("Transferred from"))).toBe(true);
    as("u-r1");
    await expect(demoEsims.getEsim(e.id)).rejects.toMatchObject({ status: 404 });
  });

  it("to direct sales clears the customer", async () => {
    const e = endedEsim("r1");
    await demoEsims.transferEsim(e.id, { toResellerId: null, customerId: null, reason: "Back to direct sales" });
    expect(esimView(db(), e)).toMatchObject({ resellerId: null, customerId: null });
  });
});

describe("bulk actions", () => {
  it("suspend and reactivate follow the single-action rules and log each eSIM", async () => {
    const s = db();
    const own = s.esims.filter((x) => x.resellerId === "r1");
    const active = own.filter((x) => x.status === "ACTIVE").slice(0, 3);
    const byRule = s.esims.find((x) => x.suspendedBy === "rule")!;
    byRule.resellerId = "r1";
    as("u-r1");
    const sus = await demoEsims.bulkSetStatus([...active.map((x) => x.id), byRule.id], { action: "suspend", reason: "Lost phones" });
    expect(sus.done).toHaveLength(3);
    expect(sus.skipped).toEqual([expect.objectContaining({ id: byRule.id, reason: "Already suspended" })]);
    expect(s.audit.filter((a) => a.action === "esim.suspended" && a.summary.includes("(bulk)"))).toHaveLength(3);
    const re = await demoEsims.bulkSetStatus([...active.map((x) => x.id), byRule.id], { action: "reactivate" });
    expect(re.done.map((d) => d.id)).toEqual(active.map((x) => x.id));
    expect(re.skipped[0]!.reason).toMatch(/alert rule/);
  });

  it("a reseller can't reach another reseller's eSIMs", async () => {
    const foreign = db().esims.find((x) => x.resellerId === "r2" && x.status === "ACTIVE")!;
    as("u-r1");
    const r = await demoEsims.bulkSetStatus([foreign.id], { action: "suspend" });
    expect(r.failed).toEqual([expect.objectContaining({ reason: "Not found" })]);
    expect(foreign.status).toBe("ACTIVE");
  });

  it("assign package: preview counts the reserve and the eSIMs that will wait; apply makes one order each", async () => {
    const s = db();
    as("u-r1");
    const plan = s.plans.find((p) => p.status === "available" && p.sponsor === "SP05" && (!p.allowedResellerIds || p.allowedResellerIds.includes("r1")))!;
    const ids = s.esims.filter((x) => x.resellerId === "r1" && x.status !== "END_OF_LIFE").slice(0, 4).map((x) => x.id);
    const other = s.esims.find((x) => x.resellerId === "r1" && x.sponsor !== "SP05");
    const all = other ? [...ids, other.id] : ids;
    const preview = await demoEsims.bulkAssignPreview(all, plan.id);
    const eligible = ids.filter((id) => s.esims.find((x) => x.id === id)!.sponsor === "SP05").length;
    expect(preview.eligible).toBe(eligible);
    expect(Number(preview.expectedTotal)).toBeCloseTo(Number(preview.expectedEach) * eligible, 2);
    expect(preview.stopped).toBe(false); // r1 is Critical, not stopped: it can still sell
    if (other) expect(preview.skipped.map((x) => x.id)).toContain(other.id);
    const orders = s.orders.length;
    const r = await demoEsims.bulkAssignPackage(all, { planId: plan.id, activation: { mode: "first_use" } }, "bulk-key");
    expect(r.done.length + r.failed.length).toBe(eligible);
    expect(s.orders.length - orders).toBe(r.done.length);
    // the same key again doesn't place the orders twice
    await demoEsims.bulkAssignPackage(all, { planId: plan.id, activation: { mode: "first_use" } }, "bulk-key");
    expect(s.orders.length - orders).toBe(r.done.length);
  });
});

describe("support tools and refresh", () => {
  it("are admin and staff only, need a reason, and record who, when and why", async () => {
    const e = db().esims.find((x) => x.resellerId === "r1" && x.status === "ACTIVE")!;
    as("u-r1");
    await expect(demoEsims.setSpeedLimit(e.id, { kbps: 1024, reason: "Saving data" })).rejects.toMatchObject({ status: 403 });
    expect((await demoEsims.getEsim(e.id)).support).toBeNull();
    as("u-support");
    await expect(demoEsims.setSpeedLimit(e.id, { kbps: 1024, reason: "" })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await expect(demoEsims.setSpeedLimit(e.id, { kbps: 1000, reason: "Saving data" })).rejects.toMatchObject({ code: "SPEED_NOT_ALLOWED" });
    await demoEsims.setSpeedLimit(e.id, { kbps: 1024, reason: "Saving data" });
    await demoEsims.setMobileData(e.id, { enabled: false, reason: "Customer asked" });
    await demoEsims.sendSms(e.id, { sender: "Support", text: "Your data is paused." });
    const sp = (await demoEsims.getEsim(e.id)).support!;
    expect(sp).toMatchObject({ speedLimitKbps: 1024, dataEnabled: false, speedChange: { by: "Kasun Silva", reason: "Saving data" }, lastSms: { sender: "Support", text: "Your data is paused." } });
    await expect(demoEsims.sendSms(e.id, { sender: "Support", text: "x".repeat(161) })).rejects.toMatchObject({ code: "SMS_TOO_LONG" });
    expect(db().audit.slice(0, 3).map((a) => a.action)).toEqual(["esim.sms_sent", "esim.data_off", "esim.speed_limit_set"]);
  });

  it("refresh updates the time and picks up a finished install", async () => {
    const e = db().esims.find((x) => x.installStatus === "downloaded")!;
    const r = await demoEsims.refreshEsim(e.id);
    expect(r.refreshedAt).toBe(NOW.toISOString());
    expect(r.changes).toEqual(["Install status is now Installed"]);
    expect((await demoEsims.getEsim(e.id)).device.imeiLast4).toMatch(/^\d{4}$/);
  });
});
