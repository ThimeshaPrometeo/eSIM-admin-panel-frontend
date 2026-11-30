import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Providers } from "@/app/providers";
import { demoCatalogue } from "@/lib/api/catalogue.demo";
import { createSeed } from "@/lib/demo/seed";
import { __setLatency, __setState, db } from "@/lib/demo/store";
import { TemplateWizard } from "./template-wizard";

beforeEach(() => {
  __setLatency(false);
  __setState(createSeed(new Date("2026-11-23T06:00:00Z")));
  db().session = { userId: "u-admin", pendingMfaUserId: null };
  // Radix (dialog, select) needs these in jsdom
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const flush = () => act(() => new Promise((r) => setTimeout(r, 20)));

describe("Create template wizard", () => {
  it("Next is blocked on General errors; 'Show all fields' shows the same errors", async () => {
    render(
      <Providers>
        <TemplateWizard open onOpenChange={() => {}} />
      </Providers>,
    );
    await flush();
    expect(screen.getByRole("heading", { name: "Create template" })).toBeTruthy();
    expect(screen.getAllByLabelText("Priority").find((el) => el.tagName === "INPUT")).toHaveProperty("value", "1");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flush();
    // still on General, with its errors
    expect(screen.getByLabelText("Template name")).toBeTruthy();
    const stepErrors = ["Enter a template name.", "Choose the eSIM sponsor.", "Choose a location zone."];
    for (const m of stepErrors) expect(screen.getByText(m)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Show all fields" }));
    await flush();
    for (const m of stepErrors) expect(screen.getByText(m)).toBeTruthy();
    // one form: every section at once, one "Create template" button
    for (const h of ["General", "Traffic", "Throttling", "Recurring", "Review"]) expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create template" }));
    await flush();
    expect(screen.getByText("Enter how many days the package is valid.")).toBeTruthy();
    expect(screen.getByText("Enter the data in GB.")).toBeTruthy();
  });

  it("'Create similar' pre-fills every field as a new Draft named '<name> (copy)'", async () => {
    const italy = (await demoCatalogue.listPlans({})).find((p) => p.name === "Italy")!;
    render(
      <Providers>
        <TemplateWizard open onOpenChange={() => {}} initial={italy} />
      </Providers>,
    );
    await flush();
    expect(screen.getByLabelText("Template name")).toHaveProperty("value", "Italy (copy)");
    fireEvent.click(screen.getByRole("switch", { name: "Show all fields" }));
    await flush();
    expect(screen.getByLabelText("Valid (days)")).toHaveProperty("value", "31");
    expect(screen.getByLabelText("Data (GB)")).toHaveProperty("value", "30");
    expect(screen.getByLabelText("Number of renewals")).toHaveProperty("value", "7");
    expect(screen.getByTestId("recurring-commitment").textContent).toContain("7 x 30 GB = 210 GB over about 7 months");
    expect(screen.getByRole("radio", { name: /Draft/ }).getAttribute("aria-checked")).toBe("true");
  });
});
