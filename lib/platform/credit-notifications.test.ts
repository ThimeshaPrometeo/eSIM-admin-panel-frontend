import { describe, expect, it } from "vitest";
import {
  classifyCredit,
  criteriaReached,
  DEFAULT_RULES,
  DEFAULT_TEMPLATES,
  defaultNotificationSettings,
  emailVars,
  levelAmount,
  levelChange,
  overallDelivery,
  personalReached,
  reminderDue,
  renderTemplate,
  templateFor,
  unknownPlaceholders,
  validateRules,
  type CreditFigures,
  type LevelRules,
} from "./credit-notifications";

/** €1,000 last top-up, €100 a day, stop at €0. */
const fig = (credit: number, over: Partial<CreditFigures> = {}): CreditFigures => ({ credit, stopped: false, lastTopup: 1000, avgDaily: 100, stopThreshold: 0, ...over });
const only = (k: "percent" | "amount" | "days", low: number, critical: number): LevelRules => ({
  low: { percent: null, amount: null, days: null, [k]: low },
  critical: { percent: null, amount: null, days: null, [k]: critical },
});

describe("trigger rules: any of % of last top-up, amount, days left", () => {
  it("% of the last top-up", () => {
    const r = only("percent", 25, 10);
    expect(classifyCredit(fig(251), r)).toBe("ok");
    expect(classifyCredit(fig(250), r)).toBe("low"); // at the line counts
    expect(classifyCredit(fig(100), r)).toBe("critical");
    expect(classifyCredit(fig(100, { lastTopup: 0 }), r)).toBe("ok"); // no top-up yet: % can't trigger
  });

  it("a fixed amount", () => {
    const r = only("amount", 50, 20);
    expect(classifyCredit(fig(50.01, { avgDaily: 0 }), r)).toBe("ok");
    expect(classifyCredit(fig(50, { avgDaily: 0 }), r)).toBe("low");
    expect(classifyCredit(fig(19.99, { avgDaily: 0 }), r)).toBe("critical");
  });

  it("estimated days left (credit above the stop threshold ÷ usage a day)", () => {
    const r = only("days", 3, 1);
    expect(classifyCredit(fig(301), r)).toBe("ok");
    expect(classifyCredit(fig(300), r)).toBe("low");
    expect(classifyCredit(fig(100), r)).toBe("critical");
    // measured above the stop threshold
    expect(classifyCredit(fig(350, { stopThreshold: 100 }), r)).toBe("low");
    // no usage: days can't trigger
    expect(classifyCredit(fig(1, { avgDaily: 0 }), r)).toBe("ok");
  });

  it("any one condition is enough; each is optional", () => {
    // €400 is 40% of the top-up and 4 days, but below the €500 amount
    const r: LevelRules = { low: { percent: 25, amount: 500, days: 3 }, critical: { percent: 10, amount: null, days: 1 } };
    expect(criteriaReached(r.low, fig(400))).toEqual(["amount"]);
    expect(classifyCredit(fig(400), r)).toBe("low");
    expect(criteriaReached(DEFAULT_RULES.low, fig(40))).toEqual(["percent", "amount", "days"]);
  });

  it("Stopped at the stop threshold or when the wallet is stopped", () => {
    expect(classifyCredit(fig(0), DEFAULT_RULES)).toBe("stopped");
    expect(classifyCredit(fig(500, { stopped: true }), DEFAULT_RULES)).toBe("stopped");
    expect(classifyCredit(fig(100, { stopThreshold: 100 }), DEFAULT_RULES)).toBe("stopped");
  });

  it("the € level of a rule is the highest of its conditions", () => {
    expect(levelAmount(DEFAULT_RULES.low, { lastTopup: 1000, avgDaily: 100, stopThreshold: 0 })).toBe(300); // 3 days
    expect(levelAmount(DEFAULT_RULES.low, { lastTopup: 1000, avgDaily: 0, stopThreshold: 0 })).toBe(250); // 25%
    expect(levelAmount(DEFAULT_RULES.critical, { lastTopup: 0, avgDaily: 0, stopThreshold: 0 })).toBe(20); // amount only
  });

  it("validates: at least one condition, Critical below Low", () => {
    expect(validateRules(DEFAULT_RULES)).toBeNull();
    expect(validateRules({ ...DEFAULT_RULES, low: { percent: null, amount: null, days: null } })).toMatch(/at least one/);
    expect(validateRules({ low: DEFAULT_RULES.low, critical: { ...DEFAULT_RULES.critical, amount: 60 } })).toMatch(/below/);
    expect(validateRules({ low: DEFAULT_RULES.low, critical: { ...DEFAULT_RULES.critical, percent: 0 } })).toMatch(/between 1% and 100%/);
  });
});

describe("once per level", () => {
  it("sends a level when it gets worse, nothing while it stays, Resumed when leaving Stopped", () => {
    expect(levelChange("ok", "low")).toBe("low");
    expect(levelChange("low", "low")).toBeNull();
    expect(levelChange("low", "critical")).toBe("critical");
    expect(levelChange("ok", "critical")).toBe("critical"); // a jump sends Critical only
    expect(levelChange("critical", "low")).toBeNull(); // better: nothing (and Low can be sent again later)
    expect(levelChange("critical", "stopped")).toBe("stopped");
    expect(levelChange("stopped", "ok")).toBe("resumed");
    expect(levelChange("stopped", "critical")).toBe("resumed");
  });
});

describe("reminders", () => {
  const on = { enabled: true, everyHours: 24 };
  const sent = "2026-12-01T08:00:00Z";
  it("every N hours while Critical or Stopped, off by default", () => {
    expect(defaultNotificationSettings([]).reminder).toEqual({ enabled: false, everyHours: 24 });
    expect(reminderDue("critical", sent, new Date("2026-12-02T07:59:00Z"), on)).toBe(false);
    expect(reminderDue("critical", sent, new Date("2026-12-02T08:00:00Z"), on)).toBe(true);
    expect(reminderDue("stopped", sent, new Date("2026-12-03T08:00:00Z"), on)).toBe(true);
    expect(reminderDue("low", sent, new Date("2026-12-09T08:00:00Z"), on)).toBe(false);
    expect(reminderDue("critical", sent, new Date("2026-12-09T08:00:00Z"), { ...on, enabled: false })).toBe(false);
    expect(reminderDue("critical", null, new Date("2026-12-09T08:00:00Z"), on)).toBe(false);
  });
});

describe("the reseller's personal threshold", () => {
  it("amount or days left", () => {
    expect(personalReached({ kind: "amount", value: 150 }, fig(150))).toBe(true);
    expect(personalReached({ kind: "amount", value: 150 }, fig(151))).toBe(false);
    expect(personalReached({ kind: "days", value: 5 }, fig(500))).toBe(true);
    expect(personalReached({ kind: "days", value: 5 }, fig(501))).toBe(false);
    expect(personalReached({ kind: "days", value: 5 }, fig(1, { stopped: true }))).toBe(false);
    expect(personalReached(null, fig(1))).toBe(false);
  });
});

describe("templates", () => {
  it("fills the placeholders in the email's language", () => {
    const en = emailVars("en", { reseller: "Nomad Connect", credit: 1234.5, daysLeft: 2.7, stopThreshold: 0, topupLink: "https://x/esim/wallet" });
    expect(renderTemplate("{reseller}: {credit}, {days_left}, stop at {stop_threshold}. {topup_link}", en)).toBe("Nomad Connect: €1,234.50, about 2 days, stop at €0.00. https://x/esim/wallet");
    const it = emailVars("it", { reseller: "Nomad Connect", credit: 12345.6, daysLeft: 0.4, stopThreshold: 0, topupLink: "" });
    expect(it.credit).toMatch(/12\.345,60\s€/);
    expect(it.days_left).toBe("meno di un giorno");
    expect(renderTemplate("{unknown} {credit}", en)).toBe("{unknown} €1,234.50");
    expect(unknownPlaceholders("Hi {reseller} {credt}")).toEqual(["credt"]);
  });

  it("every default template uses only known placeholders, and an empty Italian one falls back to English", () => {
    for (const lang of ["en", "it"] as const)
      for (const t of Object.values(DEFAULT_TEMPLATES[lang])) expect(unknownPlaceholders(t.subject + t.body)).toEqual([]);
    const t = structuredClone(DEFAULT_TEMPLATES);
    t.it.low = { subject: "", body: "" };
    expect(templateFor(t, "low", "it")).toEqual(DEFAULT_TEMPLATES.en.low);
    expect(templateFor(t, "critical", "it")).toEqual(DEFAULT_TEMPLATES.it.critical);
  });

  it("a row's status is its worst recipient", () => {
    expect(overallDelivery(["delivered", "bounced", "read"])).toBe("bounced");
    expect(overallDelivery(["delivered", "read"])).toBe("delivered");
    expect(overallDelivery(["queued", "delivered"])).toBe("queued");
  });
});
