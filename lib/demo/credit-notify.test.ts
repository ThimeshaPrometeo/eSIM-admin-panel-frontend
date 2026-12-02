/**
 * The credit notification job (spec 8.15a): each level once, reminders,
 * recipients by permission and by everyone's choices, the reseller's own
 * extras, admin overrides, and the sent log as each side sees it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { demoCreditNotifications as api } from "@/lib/api/credit-notifications.demo";
import { ApiError } from "@/lib/api/errors";
import { DEFAULT_RULES } from "@/lib/platform/credit-notifications";
import { chargeUsage, creditWallet } from "./billing";
import { creditReminderTick, planRecipients, sendCreditNotification } from "./credit-notify";
import { creditStatus, lastTopup } from "./derive";
import { createSeed } from "./seed";
import { __setLatency, __setState, db } from "./store";

const as = (userId: string) => {
  db().session = { userId, pendingMfaUserId: null };
};
const wallet = (id: string) => db().wallets.find((w) => w.id === id)!;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ApiError ? e.code : String(e);
  }
};
const livePackage = (resellerId: string) => db().packages.find((p) => p.state === "active" && !p.adminBlocked && db().esims.find((e) => e.id === p.esimId)?.resellerId === resellerId)!;
/** Takes the credit down to `credit`. */
const spendTo = (walletId: string, credit: number) => {
  const s = db();
  const w = wallet(walletId);
  chargeUsage(s, w, { esimId: livePackage(w.resellerId!).esimId, date: s.seededOn, amount: w.balance - credit, estimated: false });
};
const sentFor = (walletId: string) => db().sentNotifications.filter((n) => n.walletId === walletId);
const addresses = (p: { address: string }[]) => p.map((x) => x.address).sort();

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
});

describe("demo data", () => {
  it("has sent notifications of every level, one reseller with overrides and one with extra recipients", () => {
    const s = db();
    const levels = new Set(s.sentNotifications.map((n) => n.level));
    for (const l of ["low", "critical", "stopped", "resumed", "personal"]) expect(levels, l).toContain(l);
    expect(s.resellerNotify.r4!.rules).not.toBeNull();
    expect(s.resellerNotify.r1!.extraEmails.length).toBe(2);
    // a mistyped extra address bounces
    expect(s.sentNotifications.some((n) => n.recipients.some((r) => r.address === "finance@lankaroam.exmaple" && r.status === "bounced"))).toBe(true);
    // the levels the log ends on are the levels the wallets are at
    for (const w of s.wallets) expect(w.alertedLevel, w.id).toBe(creditStatus(s, w));
  });

  it("the log follows the credit model: Stopped at €0, Resumed after a top-up above the threshold", () => {
    const s = db();
    for (const n of s.sentNotifications.filter((x) => x.level === "stopped")) expect(n.credit).toBeLessThanOrEqual(s.settings.creditStopThreshold);
    const resumed = s.sentNotifications.find((x) => x.level === "resumed")!;
    expect(s.creditEvents.some((e) => e.walletId === resumed.walletId && e.kind === "resumed" && e.at === resumed.at)).toBe(true);
  });
});

describe("once per level", () => {
  it("sends Low, Critical, Stopped and Resumed once each as the credit moves", () => {
    const s = db();
    const w = wallet("w-r2");
    const before = sentFor(w.id).length;
    spendTo(w.id, 400); // ≤ 25% of the last top-up (€2,286.81), above 10%, over 3 days left
    expect(sentFor(w.id).slice(0, 2).map((n) => n.level)).toEqual(["low", "low"]); // email + in-app
    spendTo(w.id, 390); // still Low: nothing new
    expect(sentFor(w.id).length).toBe(before + 2);
    spendTo(w.id, 15); // ≤ €20: Critical
    expect(sentFor(w.id)[0]!.level).toBe("critical");
    spendTo(w.id, 0);
    expect(sentFor(w.id)[0]!.level).toBe("stopped");
    creditWallet(s, w, 1000, { type: "topup", reference: "RC-T", description: "test" });
    expect(sentFor(w.id)[0]!.level).toBe("resumed");
    const counts = sentFor(w.id).slice(0, 8).reduce<Record<string, number>>((a, n) => ((a[n.level] = (a[n.level] ?? 0) + 1), a), {});
    expect(counts).toEqual({ low: 2, critical: 2, stopped: 2, resumed: 2 });
  });
});

describe("reminders", () => {
  it("none by default; every N hours while Critical or Stopped when switched on", () => {
    const s = db();
    const w = wallet("w-r5"); // stopped three days ago
    creditReminderTick(s, new Date());
    expect(sentFor(w.id).some((n) => n.reminder)).toBe(false);
    s.creditNotify.reminder = { enabled: true, everyHours: 24 };
    const now = new Date();
    creditReminderTick(s, now);
    const first = sentFor(w.id).filter((n) => n.reminder);
    expect(first.map((n) => n.level)).toEqual(["stopped", "stopped"]);
    expect(first[0]!.subject.startsWith("Reminder: ")).toBe(true);
    // not again until 24 hours after the reminder
    creditReminderTick(s, new Date(now.getTime() + 23 * 3600000));
    expect(sentFor(w.id).filter((n) => n.reminder).length).toBe(2);
    creditReminderTick(s, new Date(now.getTime() + 24 * 3600000));
    expect(sentFor(w.id).filter((n) => n.reminder).length).toBe(4);
    // Low gets no reminders
    expect(s.sentNotifications.filter((n) => n.reminder && n.walletId === "w-r3")).toEqual([]);
  });
});

describe("recipients by permission", () => {
  it("owner, assistants with wallet access only, extra emails, and the chosen admins", () => {
    const s = db();
    const w = wallet("w-r1");
    const critical = planRecipients(s, w, "critical");
    // Sahan has no wallet access; Ruwan is disabled; Ishara has it
    expect(addresses(critical.email)).toEqual(["accounts@lankaroam.example", "amaya@lankaroam.example", "finance@lankaroam.exmaple", "ishara@lankaroam.example", "nadeesha@company.example"]);
    expect(critical.inApp.map((r) => r.userId).sort()).toEqual(["u-admin", "u-ishara", "u-r1"]);
    // admins aren't on Low by default; Ishara chose in-app only for Low
    const low = planRecipients(s, w, "low");
    expect(addresses(low.email)).toEqual(["accounts@lankaroam.example", "amaya@lankaroam.example", "finance@lankaroam.exmaple"]);
    expect(low.inApp.map((r) => r.userId).sort()).toEqual(["u-ishara", "u-r1"]);
  });

  it("a staff member chosen on a level; the daily summary replaces their individual emails", () => {
    const s = db();
    const w = wallet("w-r4"); // Coral Bay's override: Kasun on Low
    expect(planRecipients(s, w, "low").email.map((r) => r.userId)).toContain("u-support");
    s.creditNotify.adminDailySummary = true;
    const p = planRecipients(s, wallet("w-r1"), "critical");
    expect(p.email.some((r) => r.kind === "staff")).toBe(false);
    expect(p.summary.map((r) => r.userId)).toEqual(["u-admin"]);
    expect(p.inApp.some((r) => r.userId === "u-admin")).toBe(true);
    const [email] = sendCreditNotification(s, wallet("w-r1"), "critical");
    expect(email!.recipients.find((r) => r.kind === "staff")!.status).toBe("queued");
  });

  it("the house wallet goes to admins and staff only", () => {
    const p = planRecipients(db(), wallet("w-house"), "stopped");
    expect(p.email.every((r) => r.kind === "staff")).toBe(true);
    expect(p.email.length).toBeGreaterThan(0);
  });

  it("the reseller can't turn off Critical and Stopped emails to the owner", async () => {
    as("u-r1");
    const mine = await api.getMyCreditNotifications();
    const off = { email: false, inApp: false };
    const saved = await api.updateMyCreditNotifications({
      extraEmails: mine.extraEmails,
      personalThreshold: mine.personalThreshold,
      language: "en",
      userChannels: { "u-r1": { low: off, critical: off, stopped: off, resumed: off } },
    });
    const owner = saved.people.find((p) => p.userId === "u-r1")!;
    expect(owner.channels.low).toEqual(off);
    expect(owner.channels.critical).toEqual({ email: true, inApp: false });
    expect(owner.channels.stopped).toEqual({ email: true, inApp: false });
    expect(planRecipients(db(), wallet("w-r1"), "critical").email.some((r) => r.userId === "u-r1")).toBe(true);
    expect(planRecipients(db(), wallet("w-r1"), "low").email.some((r) => r.userId === "u-r1")).toBe(false);
  });

  it("who may change the reseller's own settings: the reseller and assistants who manage the wallet", async () => {
    const input = { extraEmails: ["ops@lankaroam.example"], personalThreshold: { kind: "days" as const, value: 4 }, language: "it" as const, userChannels: {} };
    as("u-ishara"); // wallet view + top-up requests: manages
    expect(await code(api.updateMyCreditNotifications(input))).toBe("ok");
    expect(db().resellerNotify.r1!.language).toBe("it");
    as("u-sahan"); // no wallet access
    expect(await code(api.getMyCreditNotifications())).toBe("FORBIDDEN");
    expect(await code(api.updateMyCreditNotifications(input))).toBe("FORBIDDEN");
    as("u-r1");
    expect(await code(api.updateMyCreditNotifications({ ...input, extraEmails: ["not-an-email"] }))).toBe("INVALID_EMAIL");
    as("u-admin"); // the reseller's own part is theirs
    expect(await code(api.updateMyCreditNotifications(input))).toBe("FORBIDDEN");
  });
});

describe("defaults and overrides", () => {
  it("admins change the defaults, staff only see them; new rules re-check every wallet", async () => {
    as("u-support");
    const view = await api.getCreditNotificationSettings();
    expect(view.rules).toEqual(DEFAULT_RULES);
    expect(await code(api.updateCreditNotificationSettings(view))).toBe("FORBIDDEN");
    as("u-admin");
    expect(await code(api.updateCreditNotificationSettings({ ...view, rules: { ...view.rules, critical: { ...view.rules.critical, amount: 80 } } }))).toBe("CREDIT_THRESHOLDS");
    // Low at €1,500 makes Blue Horizon (€1,240) Low at once, and notifies it
    await api.updateCreditNotificationSettings({ ...view, rules: { ...view.rules, low: { ...view.rules.low, amount: 1500 } } });
    expect(creditStatus(db(), wallet("w-r2"))).toBe("low");
    expect(sentFor("w-r2")[0]!.level).toBe("low");
    // Coral Bay keeps its own rules
    expect(creditStatus(db(), wallet("w-r4"))).toBe("ok");
  });

  it("a reseller override applies to that reseller only, and resets to the defaults", async () => {
    as("u-admin");
    const r = await api.getResellerCreditNotifications("r2");
    expect(r.overridden.rules).toBe(false);
    const rules = { ...r.rules, low: { ...r.rules.low, amount: 1300 } };
    const after = await api.updateResellerCreditOverrides("r2", { rules, recipients: null });
    expect(after.overridden).toMatchObject({ rules: true, recipients: false, by: "Nadeesha Perera" });
    expect(creditStatus(db(), wallet("w-r2"))).toBe("low");
    expect(creditStatus(db(), wallet("w-r6"))).toBe("ok");
    const reset = await api.resetResellerCreditOverrides("r2");
    expect(reset.rules).toEqual(DEFAULT_RULES);
    expect(creditStatus(db(), wallet("w-r2"))).toBe("ok");
  });

  it("the personal threshold reaches the reseller's people only", () => {
    const s = db();
    const p = planRecipients(s, wallet("w-r1"), "personal");
    expect(p.email.some((r) => r.kind === "staff")).toBe(false);
    expect(p.inApp.map((r) => r.userId).sort()).toEqual(["u-ishara", "u-r1"]);
    // sent once when reached, again only after the credit went back above it
    const w = wallet("w-r1");
    creditWallet(s, w, 500, { type: "topup", reference: "RC-P", description: "test" });
    expect(w.personalAlerted).toBe(false);
    const n = sentFor(w.id).filter((x) => x.level === "personal").length;
    spendTo(w.id, 140);
    spendTo(w.id, 130);
    expect(sentFor(w.id).filter((x) => x.level === "personal").length).toBe(n + 2);
    expect(lastTopup(s, w)!.amount).toBe(500);
  });
});

describe("the sent log", () => {
  it("admins see every reseller; the reseller side sees its own rows without our admins' addresses", async () => {
    as("u-admin");
    const all = await api.listSentNotifications();
    expect(new Set(all.map((n) => n.resellerId)).size).toBeGreaterThan(3);
    expect(all.some((n) => n.recipients.some((r) => r.kind === "staff"))).toBe(true);
    const r1 = await api.listSentNotifications({ resellerId: "r1", level: "critical" });
    expect(r1.every((n) => n.resellerId === "r1" && n.level === "critical")).toBe(true);
    expect(r1.find((n) => n.channel === "email")!.status).toBe("bounced");
    as("u-r1");
    const mine = await api.listSentNotifications();
    expect(mine.every((n) => n.resellerId === "r1")).toBe(true);
    expect(mine.some((n) => n.recipients.some((r) => r.kind === "staff"))).toBe(false);
    as("u-sahan");
    expect(await code(api.listSentNotifications())).toBe("FORBIDDEN");
  });

  it("the test email renders the template with sample values (admins only)", async () => {
    as("u-admin");
    const t = await api.sendTestCreditEmail({ level: "low", language: "en", template: { subject: "Hi {reseller}", body: "{credit} · {days_left}" } });
    expect(t).toMatchObject({ to: "nadeesha@company.example", subject: "[Test] Hi Lanka Roam Travels", body: "€49.02 · less than a day" });
    as("u-support");
    expect(await code(api.sendTestCreditEmail({ level: "low", language: "en", template: { subject: "a", body: "b" } }))).toBe("FORBIDDEN");
  });
});
