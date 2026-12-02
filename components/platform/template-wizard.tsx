"use client";

/**
 * Create a package template, modelled on the supplier's OCS form.
 *
 * - A step-by-step wizard (General → Traffic → Throttling → Recurring →
 *   Review). Edits happen in place on the template page, not here.
 * - "Create similar": `initial` pre-fills every field from a template, as a
 *   new Draft named "<name> (copy)".
 * - "Show all fields" shows every section on one form. Both use the same
 *   validation (lib/platform/template-form.ts).
 * - Saving goes through the supplier API, or (Settings → template method "OCS
 *   portal") ends with the values to enter in the OCS portal, then "Sync from OCS".
 */
import { useId, useState } from "react";
import { AlertTriangle, Check, Info, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { CopyButton } from "@/components/platform/fields";
import { useAction } from "@/hooks/use-action";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { peopleApi } from "@/lib/api/people";
import { formatMoney, formatPerGb } from "@/lib/platform/money";
import { SPONSORS, type SponsorId } from "@/lib/platform/sponsors";
import {
  EMPTY_TEMPLATE,
  MAX_THRESHOLDS,
  SPEED_LIMITS_KBPS,
  TEMPLATE_STEPS,
  formatSpeed,
  fromTemplate,
  gbToBytes,
  recurringSummary,
  totalCommitment,
  stepOf,
  toTemplateInput,
  validateTemplate,
  type TemplateErrors,
  type TemplateFormValues,
  type TemplateStep,
} from "@/lib/platform/template-form";
import type { Plan, PriceRange, TemplateSaveResult } from "@/lib/platform/types";
import { formatPlanData } from "@/lib/platform/units";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export { planToInput } from "@/lib/platform/template-input";
import { planToInput } from "@/lib/platform/template-input";

export function TemplateWizard({ open, onOpenChange, initial }: { open: boolean; onOpenChange: (o: boolean) => void; initial?: Plan | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-3rem)] flex-col sm:max-w-3xl">{open ? <WizardBody initial={initial ?? null} onDone={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

/** "Create similar": the template's values as a new Draft named "<name> (copy)". */
export function similarValues(p: Plan): TemplateFormValues {
  const input = planToInput(p);
  return { ...fromTemplate({ ...input, status: "draft" }), name: `${p.name} (copy)`.slice(0, 64), status: "draft" };
}

function WizardBody({ initial, onDone }: { initial: Plan | null; onDone: () => void }) {
  const [v, setV] = useState<TemplateFormValues>(() => (initial ? similarValues(initial) : EMPTY_TEMPLATE));
  const [step, setStep] = useState<TemplateStep>("general");
  const [showAll, setShowAll] = useState(false);
  // errors show for the steps the user tried to leave (or everything after a submit)
  const [checked, setChecked] = useState<Set<TemplateStep>>(new Set());
  const [guide, setGuide] = useState<Extract<TemplateSaveResult, { kind: "ocs_portal" }> | null>(null);
  const zones = useResource(() => catalogueApi.listZones(), ["zones"]);
  const settings = useResource(() => catalogueApi.getTemplateSettings(), ["template-settings"]);
  const { run, pending } = useAction();
  const { t, name } = useI18n();

  const set = <K extends keyof TemplateFormValues>(k: K, value: TemplateFormValues[K]) => setV((x) => ({ ...x, [k]: value }));
  const errors = validateTemplate(v, zones.data ?? []);
  const shown: TemplateErrors = Object.fromEntries(Object.entries(errors).filter(([k]) => checked.has(stepOf(k))));
  const stepHasErrors = (st: TemplateStep) => Object.keys(errors).some((k) => stepOf(k) === st);

  const submit = async () => {
    setChecked(new Set(TEMPLATE_STEPS.map((s) => s.id)));
    const bad = Object.keys(errors)[0];
    if (bad) {
      if (!showAll) setStep(stepOf(bad));
      return;
    }
    const input = toTemplateInput(v);
    const r = await run(() => catalogueApi.createPlan(input), {
      success: (res) => t(res.kind === "ocs_portal" ? "Enter the template in the OCS portal" : input.status === "draft" ? "Template created as a draft" : "Template created"),
    });
    if (!r.ok) return;
    if (r.result.kind === "ocs_portal") setGuide(r.result);
    else onDone();
  };

  const idx = TEMPLATE_STEPS.findIndex((s) => s.id === step);
  const next = () => {
    setChecked((c) => new Set(c).add(step));
    if (stepHasErrors(step)) return;
    setStep(TEMPLATE_STEPS[Math.min(idx + 1, TEMPLATE_STEPS.length - 1)]!.id);
  };

  if (guide) return <OcsGuide guide={guide} onDone={onDone} />;

  const sections: Record<TemplateStep, React.ReactNode> = {
    general: <GeneralStep v={v} set={set} errors={shown} zones={zones.data ?? []} />,
    traffic: <TrafficStep v={v} set={set} errors={shown} />,
    throttling: <ThrottlingStep v={v} setV={setV} errors={shown} />,
    recurring: <RecurringStep v={v} set={set} errors={shown} />,
    review: <ReviewStep v={v} set={set} errors={shown} zoneName={zones.data?.find((z) => z.id === v.zoneId)?.name ?? "-"} />,
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{initial ? t("Create a template like {name}", { name: name(initial.name) }) : "Create template"}</DialogTitle>
        <DialogDescription>
          {t("A prepaid package template, as in the supplier's OCS. Data only: calls and SMS are not used.")}
          {settings.data?.writeMethod === "ocs_portal" ? ` ${t("Templates are entered by hand in the OCS portal: you'll get the values to copy.")}` : ""}
        </DialogDescription>
      </DialogHeader>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        {showAll ? (
          <p className="text-small text-fg-3">{t("Every section on one form.")}</p>
        ) : (
          <nav aria-label={t("Steps")} className="flex flex-wrap items-center gap-1">
            {TEMPLATE_STEPS.map((s, i) => {
              const done = i < idx;
              const current = s.id === step;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-current={current ? "step" : undefined}
                  disabled={i > idx}
                  onClick={() => setStep(s.id)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-small transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50",
                    current ? "bg-surface-3 font-medium text-fg shadow-[inset_0_1px_0_var(--highlight),0_0_0_1px_var(--border)]" : "text-fg-2 hover:text-fg",
                  )}
                >
                  <span className={cn("grid size-5 place-items-center rounded-full text-[11px] tabular", done ? "bg-primary-solid text-white" : "border border-border-strong")}>
                    {done ? <Check className="size-3" strokeWidth={2.5} /> : i + 1}
                  </span>
                  {t(s.label)}
                  {checked.has(s.id) && stepHasErrors(s.id) ? <span className="size-1.5 rounded-full bg-danger" aria-label={t("has errors")} /> : null}
                </button>
              );
            })}
          </nav>
        )}
        <label className="flex items-center gap-2 text-small font-medium text-fg-2">
          {t("Show all fields")}
          <Switch checked={showAll} onCheckedChange={setShowAll} aria-label={t("Show all fields")} />
        </label>
      </div>

      <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6 py-4" data-testid="template-form">
        {showAll ? (
          <div className="flex flex-col gap-6">
            {TEMPLATE_STEPS.map((s) => (
              <section key={s.id} aria-labelledby={`sec-${s.id}`}>
                <h3 id={`sec-${s.id}`} className="mb-3 text-body font-semibold">
                  {t(s.label)}
                </h3>
                {sections[s.id]}
              </section>
            ))}
          </div>
        ) : (
          sections[step]
        )}
      </div>

      <DialogFooter className="border-t border-border pt-3">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {!showAll && idx > 0 ? (
          <Button variant="secondary" onClick={() => setStep(TEMPLATE_STEPS[idx - 1]!.id)}>
            Back
          </Button>
        ) : null}
        {!showAll && step !== "review" ? (
          <Button onClick={next}>Next</Button>
        ) : (
          <Button disabled={pending} onClick={submit}>
            Create template
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

type StepProps = { v: TemplateFormValues; set: <K extends keyof TemplateFormValues>(k: K, value: TemplateFormValues[K]) => void; errors: TemplateErrors };

function GeneralStep({ v, set, errors, zones }: StepProps & { zones: { id: string; name: string; sponsor: SponsorId; countryCount: number; networkCount: number; unpricedNetworks: number; demoZone: boolean }[] }) {
  const id = useId();
  const options = zones.filter((z) => !v.sponsor || z.sponsor === v.sponsor);
  const zone = zones.find((z) => z.id === v.zoneId);
  const { t } = useI18n();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id={`${id}-name`} label="Template name" error={errors.name}>
        <Input id={`${id}-name`} value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Italy 5 months" aria-invalid={!!errors.name} />
      </Field>
      <Field id={`${id}-sponsor`} label="eSIM sponsor" error={errors.sponsor}>
        <Select
          value={v.sponsor}
          onValueChange={(x) => {
            set("sponsor", x as SponsorId);
            // the zone must belong to the sponsor
            if (zone && zone.sponsor !== x) set("zoneId", "");
          }}
        >
          <SelectTrigger id={`${id}-sponsor`} aria-invalid={!!errors.sponsor}>
            <SelectValue placeholder="Choose a sponsor" />
          </SelectTrigger>
          <SelectContent>
            {SPONSORS.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.id}
                {s.demoPrices ? ` ${t("(demo prices)")}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-zone`} label="Location zone" error={errors.zoneId}>
        <Select value={v.zoneId} onValueChange={(x) => set("zoneId", x)} disabled={!v.sponsor}>
          <SelectTrigger id={`${id}-zone`} aria-invalid={!!errors.zoneId}>
            <SelectValue placeholder={v.sponsor ? "Choose a zone" : "Choose the sponsor first"} />
          </SelectTrigger>
          <SelectContent>
            {options.map((z) => (
              <SelectItem key={z.id} value={z.id}>
                {z.name}
                {z.demoZone ? ` ${t("(demo zone)")}` : ""} · {t("{n} countries", { n: z.countryCount })} · {t("{n} networks", { n: z.networkCount })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {zone ? (
          <p className="text-small text-fg-3" data-testid="zone-summary">
            {t("{n} countries", { n: zone.countryCount })} · {t("{n} networks", { n: zone.networkCount })}
          </p>
        ) : null}
        {zone && zone.unpricedNetworks > 0 ? (
          <p role="status" className="text-small text-warning" data-testid="zone-unpriced-warning">
            {t(
              zone.unpricedNetworks === 1
                ? "{n} network in this zone has no price. Usage there goes to the admin review list and is never charged at €0."
                : "{n} networks in this zone have no price. Usage there goes to the admin review list and is never charged at €0.",
              { n: zone.unpricedNetworks },
            )}
          </p>
        ) : null}
      </Field>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-priority`} className="flex items-center gap-1.5 text-small font-medium text-fg-2">
          {t("Priority")}
          <Tooltip content="When an eSIM has several packages, this decides which is used first.">
            <button type="button" aria-label={t("About Priority")} className="text-fg-3 hover:text-fg">
              <Info className="size-3.5" strokeWidth={1.75} />
            </button>
          </Tooltip>
        </label>
        <Input id={`${id}-priority`} inputMode="numeric" value={v.priority} onChange={(e) => set("priority", e.target.value.replace(/\D/g, ""))} placeholder="1" aria-invalid={!!errors.priority} />
        {errors.priority ? <p className="text-small text-danger">{errors.priority}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-cost`} className="flex items-center gap-1.5 text-small font-medium text-fg-2">
          {t("Cost (€)")} <span className="font-normal text-fg-3">{t("(optional)")}</span>
          <Tooltip content="Informational only; billing uses per-MB network prices.">
            <button type="button" aria-label={t("About Cost (€)")} className="text-fg-3 hover:text-fg">
              <Info className="size-3.5" strokeWidth={1.75} />
            </button>
          </Tooltip>
        </label>
        <Input id={`${id}-cost`} inputMode="decimal" value={v.costEur} onChange={(e) => set("costEur", e.target.value.replace(/[^\d.,]/g, ""))} placeholder="e.g. 45.00" aria-invalid={!!errors.costEur} />
        {errors.costEur ? <p className="text-small text-danger">{errors.costEur}</p> : null}
      </div>
    </div>
  );
}

function TrafficStep({ v, set, errors }: StepProps) {
  const id = useId();
  const gb = Number(v.dataGb.replace(",", "."));
  const { t, locale } = useI18n();
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field id={`${id}-hotspot`} label="Hotspot">
        <Select value={v.hotspot ? "allowed" : "blocked"} onValueChange={(x) => set("hotspot", x === "allowed")}>
          <SelectTrigger id={`${id}-hotspot`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="allowed">Allowed</SelectItem>
            <SelectItem value="blocked">Blocked</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-days`} label="Valid (days)" error={errors.validityDays}>
        <Input id={`${id}-days`} inputMode="numeric" value={v.validityDays} onChange={(e) => set("validityDays", e.target.value.replace(/\D/g, ""))} placeholder="31" aria-invalid={!!errors.validityDays} />
      </Field>
      <Field id={`${id}-data`} label="Data (GB)" error={errors.dataGb}>
        <Input id={`${id}-data`} inputMode="decimal" value={v.dataGb} onChange={(e) => set("dataGb", e.target.value.replace(/[^\d.,]/g, ""))} placeholder="10" aria-invalid={!!errors.dataGb} />
        {!errors.dataGb && gb > 0 ? <p className="text-small text-fg-3 tabular">{t("{n} bytes (1 GB = {gb} bytes)", { n: gbToBytes(gb).toLocaleString(locale), gb: (1073741824).toLocaleString(locale) })}</p> : null}
      </Field>
      <p className="text-small text-fg-3 sm:col-span-3">{t("Calls and SMS (MOC, MTC, MO-SMS, MT-SMS) aren't used: data-only packages.")}</p>
    </div>
  );
}

function ThrottlingStep({ v, setV, errors }: Omit<StepProps, "set"> & { setV: React.Dispatch<React.SetStateAction<TemplateFormValues>> }) {
  const id = useId();
  const row = (i: number, patch: Partial<{ percent: string; kbps: string }>) => setV((x) => ({ ...x, thresholds: x.thresholds.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-center justify-between gap-3 rounded-control border border-border px-3 py-2.5 text-body font-medium">
        {t("Throttling active")}
        <Switch checked={v.throttlingOn} onCheckedChange={(on) => setV((x) => ({ ...x, throttlingOn: on }))} aria-label={t("Throttling active")} />
      </label>
      {v.throttlingOn ? (
        <>
          <div className="flex flex-col gap-2" data-testid="thresholds">
            <p className="text-small text-fg-3">{t("Up to {n} thresholds, in rising order. At each % of the data used, the speed is limited.", { n: MAX_THRESHOLDS })}</p>
            {v.thresholds.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <Field id={`${id}-p${i}`} label={t("Threshold {n}: % of data used", { n: i + 1 })} error={errors[`thresholds.${i}.percent`]}>
                  <Input id={`${id}-p${i}`} inputMode="numeric" value={r.percent} onChange={(e) => row(i, { percent: e.target.value.replace(/\D/g, "") })} placeholder={String((i + 1) * 20 + 40)} />
                </Field>
                <Field id={`${id}-l${i}`} label={t("Threshold {n}: speed limit", { n: i + 1 })} error={errors[`thresholds.${i}.kbps`]}>
                  <Select value={r.kbps} onValueChange={(x) => row(i, { kbps: x })}>
                    <SelectTrigger id={`${id}-l${i}`}>
                      <SelectValue placeholder={t("Choose a limit")} />
                    </SelectTrigger>
                    <SelectContent>
                      {SPEED_LIMITS_KBPS.map((k) => (
                        <SelectItem key={k} value={String(k)}>
                          {formatSpeed(k)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="mt-6"
                  aria-label={t("Remove threshold {n}", { n: i + 1 })}
                  disabled={v.thresholds.length === 1}
                  onClick={() => setV((x) => ({ ...x, thresholds: x.thresholds.filter((_, j) => j !== i) }))}
                >
                  <Trash2 strokeWidth={1.5} />
                </Button>
              </div>
            ))}
            {v.thresholds.length < MAX_THRESHOLDS ? (
              <Button variant="secondary" size="sm" className="self-start" onClick={() => setV((x) => ({ ...x, thresholds: [...x.thresholds, { percent: "", kbps: "" }] }))}>
                <Plus strokeWidth={1.75} />
                Add threshold
              </Button>
            ) : null}
          </div>
          <Field id={`${id}-fail`} label="If the speed limit can't be applied" error={errors.onFail}>
            <Select value={v.onFail} onValueChange={(x) => setV((y) => ({ ...y, onFail: x as "keep" | "block" }))}>
              <SelectTrigger id={`${id}-fail`} aria-invalid={!!errors.onFail}>
                <SelectValue placeholder={t("Choose")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">Keep using without limit</SelectItem>
                <SelectItem value="block">Block the package</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </>
      ) : (
        <p className="text-body text-fg-3">{t("No throttling: full speed until the data runs out.")}</p>
      )}
    </div>
  );
}

function RecurringStep({ v, set, errors }: StepProps) {
  const id = useId();
  const n = v.renewals.trim() === "" ? null : Number(v.renewals);
  const gb = Number(v.dataGb.replace(",", ".")) || 0;
  const days = Number(v.validityDays) || 0;
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-center justify-between gap-3 rounded-control border border-border px-3 py-2.5 text-body font-medium">
        {t("Recurring")}
        <Switch checked={v.recurringOn} onCheckedChange={(on) => set("recurringOn", on)} aria-label={t("Recurring")} />
      </label>
      {v.recurringOn ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id={`${id}-period`} label="Period">
              <Select value={v.period} onValueChange={(x) => set("period", x as TemplateFormValues["period"])}>
                <SelectTrigger id={`${id}-period`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field id={`${id}-every`} label="Every N periods" error={errors.every}>
              <Input id={`${id}-every`} inputMode="numeric" value={v.every} onChange={(e) => set("every", e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.every} />
            </Field>
            <Field id={`${id}-renewals`} label="Number of renewals" error={errors.renewals} hint={v.period === "monthly" ? "Empty = renews until stopped." : undefined}>
              <Input id={`${id}-renewals`} inputMode="numeric" value={v.renewals} onChange={(e) => set("renewals", e.target.value.replace(/\D/g, ""))} placeholder={v.period === "monthly" ? "Until stopped" : "e.g. 6"} aria-invalid={!!errors.renewals} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-body">
            <Checkbox checked={v.carryOver} onCheckedChange={(c) => set("carryOver", c === true)} />
            {t("Carry over unused data to the next package")}
          </label>
          {!errors.every && !errors.renewals ? (
            <div className="rounded-control bg-surface-2/60 px-3 py-2 text-body" data-testid="recurring-summary">
              <p>{recurringSummary({ period: v.period, every: Number(v.every) || 1, renewals: n, carryOver: v.carryOver })}</p>
              {gb > 0 && days > 0 ? (
                <p className="mt-1 text-small text-fg-2" data-testid="recurring-commitment">
                  {t("Total commitment:")} {totalCommitment({ period: v.period, every: Number(v.every) || 1, renewals: n, carryOver: v.carryOver }, gbToBytes(gb), days)}
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="text-small text-fg-3">{t("Each renewal is charged per MB from the buyer's credit, like any package. While the buyer's credit is stopped, renewals pause and proceed after a top-up.")}</p>
        </>
      ) : (
        <p className="text-body text-fg-3">{t("One package; it doesn't renew.")}</p>
      )}
    </div>
  );
}

function ReviewStep({ v, set, errors, zoneName }: StepProps & { zoneName: string }) {
  const id = useId();
  const dataBytes = gbToBytes(Number(v.dataGb.replace(",", ".")) || 0);
  const preview = useResource(() => catalogueApi.pricingPreview({ zoneId: v.zoneId, dataBytes }), [v.zoneId, dataBytes], !!v.zoneId && dataBytes > 0);
  const resellers = useResource(() => peopleApi.listResellerOptions(), ["reseller-options"]);
  const p = preview.data;
  const { t, locale } = useI18n();
  const gbRange = (r: PriceRange | null) => (r ? (r.min === r.max ? `${formatPerGb(r.min)}/GB` : `${formatPerGb(r.min)}–${formatPerGb(r.max)}/GB`) : t("No priced networks"));
  const thresholds = v.thresholds.filter((r) => r.percent && r.kbps);
  const values: [string, string][] = [
    ["Template name", v.name || "-"],
    ["eSIM sponsor", v.sponsor || "-"],
    ["Priority", v.priority || "-"],
    ["Location zone", `${zoneName}${p ? ` · ${t("{n} countries", { n: p.countryCount })} · ${t("{n} networks", { n: p.networks.length })}` : ""}`],
    ["Cost (€)", v.costEur ? t("{amount} (informational)", { amount: formatMoney(Number(v.costEur.replace(",", "."))) }) : "-"],
    ["Hotspot", t(v.hotspot ? "Allowed" : "Blocked")],
    ["Valid (days)", v.validityDays || "-"],
    ["Data", dataBytes > 0 ? `${formatPlanData(dataBytes)} (${t("{n} bytes", { n: dataBytes.toLocaleString(locale) })})` : "-"],
    [
      "Throttling",
      v.throttlingOn
        ? t(v.onFail === "block" ? "{limits}; block the package if it can't be applied" : v.onFail === "keep" ? "{limits}; keep using without limit if it can't be applied" : "{limits}; - if it can't be applied", {
            limits: thresholds.map((x) => `${x.percent}% → ${formatSpeed(Number(x.kbps))}`).join(", ") || "-",
          })
        : t("Off"),
    ],
    ["Recurring", v.recurringOn ? recurringSummary({ period: v.period, every: Number(v.every) || 1, renewals: v.renewals ? Number(v.renewals) : null, carryOver: v.carryOver }) : t("Off")],
  ];
  const chosen = v.resellers === "all" ? null : v.resellers;
  return (
    <div className="flex flex-col gap-5" data-testid="review-step">
      <dl className="grid gap-x-6 gap-y-2 rounded-control border border-border p-4 sm:grid-cols-2">
        {values.map(([k, val]) => (
          <div key={k} className="min-w-0">
            <dt className="text-small text-fg-3">{t(k)}</dt>
            <dd className="text-body">{val}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby={`${id}-cost`} className="grid gap-4 sm:grid-cols-2">
        <div>
          <h4 id={`${id}-cost`} className="mb-1 text-small font-medium text-fg-2">
            {t("Typical supplier cost per package")}
          </h4>
          <p className="text-body" data-testid="review-typical">
            {p?.costPerMb && dataBytes > 0 ? <span className="font-semibold tabular">{formatMoney(String((dataBytes / 1048576) * p.costPerMb.typical))}</span> : "-"}{" "}
            <span className="text-fg-3">{t("at the median network")}</span>
          </p>
          <p className="mt-2 text-small text-fg-3">{t("Nothing is reserved when it's sold: usage is charged per MB from the buyer's prepaid credit, and every eSIM of a buyer stops when their credit runs out.")}</p>
          {p?.spreadWarning ? (
            <p className="mt-3 flex items-start gap-2 text-small text-fg-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.5} />
              {t("Large price spread ({n}×): the same data costs much more on the dearest networks, so credit runs out faster there.", { n: p.spreadRatio!.toFixed(0) })}
            </p>
          ) : null}
        </div>
        <div>
          <h4 className="mb-1 text-small font-medium text-fg-2">{t("Price per GB")}</h4>
          <table className="w-full text-small" data-testid="review-prices">
            <tbody>
              <tr className="border-b border-border/60">
                <td className="py-1 text-fg-3">{t("Supplier cost")}</td>
                <td className="py-1 text-right tabular">{p ? gbRange(p.costPerMb) : "-"}</td>
              </tr>
              <tr className="border-b border-border/60">
                <td className="py-1">{t("Retail (direct sales)")}</td>
                <td className="py-1 text-right tabular">{p ? gbRange(p.retail) : "-"}</td>
              </tr>
              {(p?.resellers ?? []).map((r) => (
                <tr key={r.resellerId} className="border-b border-border/60 last:border-0">
                  <td className="py-1">
                    {r.name}
                    {r.status !== "active" ? <span className="text-fg-3"> ({t("suspended")})</span> : null}
                  </td>
                  <td className="py-1 text-right tabular">{gbRange(r.perMb)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-control border border-border p-4">
        <div>
          <p id={`${id}-status`} className="mb-2 text-small font-medium text-fg-2">
            {t("Status")}
          </p>
          <div role="radiogroup" aria-labelledby={`${id}-status`} className="grid gap-2 sm:grid-cols-2">
            {STATUS_CHOICES.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={v.status === c.value}
                onClick={() => set("status", c.value)}
                className={cn(
                  "flex flex-col items-start gap-0.5 rounded-control border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                  v.status === c.value ? "border-primary bg-[color-mix(in_oklab,var(--primary)_10%,transparent)]" : "border-border hover:bg-surface-3/40",
                )}
              >
                <span className="text-body font-medium">{t(c.label)}</span>
                <span className="text-small text-fg-3">{t(c.hint)}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-small font-medium text-fg-2">{t("Which resellers may sell it")}</p>
          <label className="mb-2 flex items-center gap-2 text-body">
            <Checkbox checked={chosen === null} onCheckedChange={(c) => set("resellers", c === true ? "all" : [])} />
            {t("All resellers")}
          </label>
          {chosen !== null ? (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {(resellers.data ?? []).map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-body">
                  <Checkbox checked={chosen.includes(r.id)} onCheckedChange={(c) => set("resellers", c === true ? [...chosen, r.id] : chosen.filter((x) => x !== r.id))} />
                  {r.name}
                  {r.status !== "active" ? <span className="text-small text-fg-3">({t("suspended")})</span> : null}
                </label>
              ))}
            </div>
          ) : null}
          {errors.resellers ? <p className="mt-1 text-small text-danger">{errors.resellers}</p> : null}
        </div>
      </section>
    </div>
  );
}

const STATUS_CHOICES: { value: TemplateFormValues["status"]; label: string; hint: string }[] = [
  { value: "draft", label: "Draft", hint: "Being prepared: not sellable, resellers don't see it." },
  { value: "available", label: "Available", hint: "Resellers allowed below can assign it at once." },
];

/** Guide mode: the values to enter in the OCS portal, then "Sync from OCS". */
function OcsGuide({ guide, onDone }: { guide: Extract<TemplateSaveResult, { kind: "ocs_portal" }>; onDone: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Create {name} in the OCS portal", { name: guide.templateName })}</DialogTitle>
        <DialogDescription>Create the template in the OCS portal (Prepaid package management) with these values, then press Sync from OCS.</DialogDescription>
      </DialogHeader>
      <dl className="mt-3 flex min-h-0 flex-col divide-y divide-border overflow-y-auto rounded-control border border-border" data-testid="ocs-guide">
        {guide.values.map((x) => (
          <div key={x.label} className="flex items-center justify-between gap-3 px-3 py-2">
            <dt className="text-small text-fg-3">{t(x.label)}</dt>
            <dd className="flex min-w-0 items-center gap-2 text-right text-body">
              <span className="truncate">{x.value}</span>
              <CopyButton value={x.value} label={t("Copy {name}", { name: x.label })} />
            </dd>
          </div>
        ))}
      </dl>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}
