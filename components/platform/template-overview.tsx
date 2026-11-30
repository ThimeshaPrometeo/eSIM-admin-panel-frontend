"use client";

/**
 * Template detail, Overview tab: one card per section of the supplier's form
 * (General, Traffic, Throttling, Recurring) plus the Pricing summary. Each card
 * has its own Edit button (admins): the fields open in place with Save and
 * Cancel on the card, and before saving the card lists what the change does
 * (`changeImpact`). No action menus.
 */
import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Info, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/platform/confirm-dialog";
import { Detail } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { TemplateOcsValues } from "@/components/platform/template-ocs-values";
import { useAction } from "@/hooks/use-action";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { dateInZone, formatDate, formatDateTime } from "@/lib/platform/dates";
import { formatMoney, formatPerGb } from "@/lib/platform/money";
import {
  MAX_THRESHOLDS,
  SPEED_LIMITS_KBPS,
  changeImpact,
  formatSpeed,
  fromTemplate,
  gbToBytes,
  recurringSummary,
  simulateSeries,
  stepOf,
  toTemplateInput,
  totalCommitment,
  validateTemplate,
  type TemplateFormValues,
  type TemplateInput,
  type TemplateStep,
} from "@/lib/platform/template-form";
import { planToInput } from "@/lib/platform/template-input";
import type { PlanDetail, PriceRange, TemplateSaveResult } from "@/lib/platform/types";
import { formatPlanData } from "@/lib/platform/units";
import { cn } from "@/lib/utils";

type SetField = <K extends keyof TemplateFormValues>(k: K, value: TemplateFormValues[K]) => void;
type EditorProps = { v: TemplateFormValues; set: SetField; setV: React.Dispatch<React.SetStateAction<TemplateFormValues>>; errors: Record<string, string> };

const perGbRange = (r: PriceRange | null) => (r ? (r.min === r.max ? formatPerGb(r.min) : `${formatPerGb(r.min)} – ${formatPerGb(r.max)}`) : "—");

export function TemplateOverview({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  const tenant = t.viewer === "tenant";
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="flex flex-col gap-4">
        <GeneralCard t={t} canEdit={canEdit} />
        <TrafficCard t={t} canEdit={canEdit} />
        <ThrottlingCard t={t} canEdit={canEdit} />
      </div>
      <div className="flex flex-col gap-4">
        <RecurringCard t={t} canEdit={canEdit} />
        {tenant ? <PricingSummaryCard t={t} /> : <ResellerPriceCard t={t} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ editable card

/**
 * A card that edits in place. `step` picks which validation errors belong to
 * it; the saved input keeps the template's status and destination list.
 */
function EditCard({
  t,
  title,
  step,
  canEdit,
  view,
  editor,
  headerExtra,
  testId,
}: {
  t: PlanDetail;
  title: string;
  step: TemplateStep;
  canEdit: boolean;
  view: ReactNode;
  editor: (p: EditorProps) => ReactNode;
  headerExtra?: ReactNode;
  testId?: string;
}) {
  const before = useMemo(() => planToInput(t), [t]);
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<TemplateFormValues>(() => fromTemplate(before));
  const [ocs, setOcs] = useState<Extract<TemplateSaveResult, { kind: "ocs_portal" }> | null>(null);
  const zones = useResource(() => catalogueApi.listZoneRows({ sponsor: t.sponsor }), ["zone-rows", t.sponsor], editing);
  const { run, pending } = useAction();
  const set: SetField = (k, value) => setV((x) => ({ ...x, [k]: value }));

  const allErrors = validateTemplate(v, zones.data ?? [{ id: t.zoneId, sponsor: t.sponsor }]);
  const errors = Object.fromEntries(Object.entries(allErrors).filter(([k]) => stepOf(k) === step));
  const valid = Object.keys(errors).length === 0;
  const next: TemplateInput | null = valid && Object.keys(allErrors).length === 0 ? { ...toTemplateInput(v), status: t.status, destinationList: t.destinationList } : null;
  const changed = !!next && JSON.stringify(next) !== JSON.stringify(before);
  const impact = next && changed ? changeImpact(before, next, t.reach) : [];

  const open = () => {
    setV(fromTemplate(before));
    setEditing(true);
  };
  const save = async () => {
    if (!next || !changed) return;
    const r = await run(() => catalogueApi.updatePlan(t.id, next), { success: (res) => (res.kind === "ocs_portal" ? "Enter the change in the OCS portal" : `${title} saved`) });
    if (!r.ok) return;
    if (r.result.kind === "ocs_portal") setOcs(r.result);
    setEditing(false);
  };

  return (
    <GlassCard className="flex flex-col gap-3" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-body font-semibold">{title}</h2>
        <div className="flex items-center gap-2">
          {headerExtra}
          {canEdit && !editing ? (
            <Button variant="ghost" size="sm" onClick={open} aria-label={`Edit ${title.toLowerCase()}`}>
              <Pencil strokeWidth={1.5} />
              Edit
            </Button>
          ) : null}
        </div>
      </div>
      {editing ? (
        <>
          {editor({ v, set, setV, errors })}
          {impact.length ? (
            <ul className="flex flex-col gap-2" aria-label="What this change does" data-testid="change-impact">
              {impact.map((w) => (
                <li key={w} className="flex items-start gap-2 rounded-control border border-[color-mix(in_oklab,var(--warning)_40%,transparent)] bg-[color-mix(in_oklab,var(--warning)_8%,transparent)] p-2.5 text-small">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.5} />
                  {w}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
            {!changed && valid ? <span className="mr-auto text-small text-fg-3">No changes yet.</span> : null}
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button disabled={pending || !changed || !valid} onClick={save}>
              Save
            </Button>
          </div>
        </>
      ) : (
        view
      )}
      <TemplateOcsValues result={ocs} onClose={() => setOcs(null)} />
    </GlassCard>
  );
}

function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button type="button" aria-label={label} className="text-fg-3 hover:text-fg">
        <Info className="size-3.5" strokeWidth={1.75} />
      </button>
    </Tooltip>
  );
}

// ------------------------------------------------------------------ General

function GeneralCard({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  const tenant = t.viewer === "tenant";
  return (
    <EditCard
      t={t}
      title="General"
      step="general"
      canEdit={canEdit}
      testId="card-general"
      view={
        <dl className="grid gap-3 sm:grid-cols-2">
          <Detail label="Template name">{t.name}</Detail>
          <Detail label="Location zone">
            {tenant ? (
              <Link href={`/esim/zones/${t.zoneId}`} className="underline-offset-4 hover:underline">
                {t.zoneName}
              </Link>
            ) : (
              t.zoneName
            )}{" "}
            <span className="text-fg-3">
              · {t.countryCount} countr{t.countryCount === 1 ? "y" : "ies"} · {t.networkCount} networks
            </span>
          </Detail>
          <Detail label="eSIM sponsor">{t.sponsor}</Detail>
          {t.destinationList ? <Detail label="Destination list">{t.destinationList}</Detail> : null}
          <Detail label="Priority">
            <span className="inline-flex items-center gap-1.5">
              {t.priority}
              <InfoTip label="About priority">When an eSIM has several packages, this decides which is used first.</InfoTip>
            </span>
          </Detail>
          {tenant ? (
            <Detail label="Cost (€)">
              <span className="inline-flex items-center gap-1.5">
                {t.costEur ? formatMoney(t.costEur) : "—"}
                <InfoTip label="About Cost (€)">Informational only, stored with the template. Billing uses per-MB network prices.</InfoTip>
              </span>
            </Detail>
          ) : null}
        </dl>
      }
      editor={(p) => <GeneralEditor t={t} {...p} />}
    />
  );
}

function GeneralEditor({ t, v, set, errors }: EditorProps & { t: PlanDetail }) {
  const id = useId();
  const zones = useResource(() => catalogueApi.listZoneRows({ sponsor: t.sponsor }), ["zone-rows", t.sponsor]);
  const moving = v.zoneId !== t.zoneId;
  const preview = useResource(() => catalogueApi.previewMoveTemplates(v.zoneId, [t.id]), ["zone-move", v.zoneId, t.id], moving && !!v.zoneId);
  const diff = moving ? preview.data?.templates[0] : undefined;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id={`${id}-name`} label="Template name" error={errors.name}>
        <Input id={`${id}-name`} value={v.name} onChange={(e) => set("name", e.target.value)} aria-invalid={!!errors.name} />
      </Field>
      <Field id={`${id}-zone`} label="Location zone" error={errors.zoneId}>
        <Select value={v.zoneId} onValueChange={(x) => set("zoneId", x)}>
          <SelectTrigger id={`${id}-zone`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(zones.data ?? []).map((z) => (
              <SelectItem key={z.id} value={z.id}>
                {z.name} · {z.countryCount} countries{z.perGb ? ` · €${z.perGb.min.toFixed(2)}–€${z.perGb.max.toFixed(2)}/GB` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {moving ? (
        <div className="rounded-control border border-border bg-surface-2/50 p-3 text-small sm:col-span-2" data-testid="zone-change-diff">
          {diff ? (
            <dl className="grid grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-1 tabular">
              <span />
              <dt className="text-fg-3">Now ({diff.fromZone})</dt>
              <dt className="text-fg-3">After ({preview.data!.toZone.name})</dt>
              <dt className="text-fg-3">Supplier price per GB</dt>
              <dd>{diff.before.perGb ? `€${diff.before.perGb.min.toFixed(2)} – €${diff.before.perGb.max.toFixed(2)}` : "—"}</dd>
              <dd>{diff.after.perGb ? `€${diff.after.perGb.min.toFixed(2)} – €${diff.after.perGb.max.toFixed(2)}` : "—"}</dd>
              <dt className="text-fg-3">Hold per package</dt>
              <dd>{formatMoney(diff.before.hold)}</dd>
              <dd className={cn(Number(diff.after.hold) > Number(diff.before.hold) ? "text-warning" : "text-fg")}>{formatMoney(diff.after.hold)}</dd>
            </dl>
          ) : (
            <span className="text-fg-3">Working out the price and hold difference…</span>
          )}
        </div>
      ) : null}
      <Detail label="eSIM sponsor">{t.sponsor} (can&apos;t change)</Detail>
      {t.destinationList ? <Detail label="Destination list">{t.destinationList} (kept as it is)</Detail> : null}
      <Field id={`${id}-prio`} label="Priority" error={errors.priority} hint="When an eSIM has several packages, this decides which is used first.">
        <Input id={`${id}-prio`} inputMode="numeric" value={v.priority} onChange={(e) => set("priority", e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.priority} />
      </Field>
      <Field id={`${id}-cost`} label="Cost (€), optional" error={errors.costEur} hint="Informational only; billing uses per-MB network prices.">
        <Input id={`${id}-cost`} inputMode="decimal" value={v.costEur} onChange={(e) => set("costEur", e.target.value.replace(/[^\d.,]/g, ""))} aria-invalid={!!errors.costEur} />
      </Field>
    </div>
  );
}

// ------------------------------------------------------------------ Traffic

function TrafficCard({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  return (
    <EditCard
      t={t}
      title="Traffic"
      step="traffic"
      canEdit={canEdit}
      testId="card-traffic"
      view={
        <dl className="grid gap-3 sm:grid-cols-3">
          <Detail label="Valid (days)">{t.validityDays}</Detail>
          <Detail label="Data">
            {formatPlanData(t.dataBytes)} <span className="block text-small text-fg-3 tabular">{t.dataBytes.toLocaleString("en-US")} bytes</span>
          </Detail>
          <Detail label="Hotspot">{t.hotspot ? "Allowed" : "Blocked"}</Detail>
        </dl>
      }
      editor={({ v, set, errors }) => <TrafficEditor v={v} set={set} errors={errors} />}
    />
  );
}

function TrafficEditor({ v, set, errors }: Pick<EditorProps, "v" | "set" | "errors">) {
  const id = useId();
  const gb = Number(v.dataGb.replace(",", "."));
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field id={`${id}-days`} label="Valid (days)" error={errors.validityDays}>
        <Input id={`${id}-days`} inputMode="numeric" value={v.validityDays} onChange={(e) => set("validityDays", e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.validityDays} />
      </Field>
      <Field id={`${id}-data`} label="Data (GB)" error={errors.dataGb}>
        <Input id={`${id}-data`} inputMode="decimal" value={v.dataGb} onChange={(e) => set("dataGb", e.target.value.replace(/[^\d.,]/g, ""))} aria-invalid={!!errors.dataGb} />
        {!errors.dataGb && gb > 0 ? <p className="text-small text-fg-3 tabular">{gbToBytes(gb).toLocaleString("en-US")} bytes</p> : null}
      </Field>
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
    </div>
  );
}

// --------------------------------------------------------------- Throttling

function ThrottlingCard({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  return (
    <EditCard
      t={t}
      title="Throttling"
      step="throttling"
      canEdit={canEdit}
      testId="card-throttling"
      view={
        t.throttling ? (
          <div>
            <ul className="flex flex-col gap-1 text-body">
              {t.throttling.thresholds.map((x) => (
                <li key={x.percent}>
                  From {x.percent}% of the data used: {formatSpeed(x.kbps)}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-small text-fg-3">If the limit can&apos;t be applied: {t.throttling.onFail === "keep" ? "keep using without limit" : "block the package"}.</p>
          </div>
        ) : (
          <p className="text-body text-fg-3">Off: full speed until the data runs out.</p>
        )
      }
      editor={(p) => <ThrottlingEditor {...p} />}
    />
  );
}

function ThrottlingEditor({ v, setV, errors }: EditorProps) {
  const id = useId();
  const row = (i: number, patch: Partial<{ percent: string; kbps: string }>) => setV((x) => ({ ...x, thresholds: x.thresholds.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center justify-between gap-3 rounded-control border border-border px-3 py-2 text-body font-medium">
        Throttling
        <Switch checked={v.throttlingOn} onCheckedChange={(on) => setV((x) => ({ ...x, throttlingOn: on }))} aria-label="Throttling" />
      </label>
      {v.throttlingOn ? (
        <>
          <p className="text-small text-fg-3">Up to {MAX_THRESHOLDS} thresholds, rising. At each % of the data used, the speed is limited.</p>
          {v.thresholds.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
              <Field id={`${id}-p${i}`} label={`% of data used (${i + 1})`} error={errors[`thresholds.${i}.percent`]}>
                <Input id={`${id}-p${i}`} inputMode="numeric" value={r.percent} onChange={(e) => row(i, { percent: e.target.value.replace(/\D/g, "") })} />
              </Field>
              <Field id={`${id}-l${i}`} label={`Speed limit (${i + 1})`} error={errors[`thresholds.${i}.kbps`]}>
                <Select value={r.kbps} onValueChange={(x) => row(i, { kbps: x })}>
                  <SelectTrigger id={`${id}-l${i}`}>
                    <SelectValue placeholder="Choose a limit" />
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
              <Button variant="ghost" size="icon-sm" className="mt-6" aria-label={`Remove threshold ${i + 1}`} disabled={v.thresholds.length === 1} onClick={() => setV((x) => ({ ...x, thresholds: x.thresholds.filter((_, j) => j !== i) }))}>
                <Trash2 strokeWidth={1.5} />
              </Button>
            </div>
          ))}
          {errors.thresholds ? <p className="text-small text-danger">{errors.thresholds}</p> : null}
          {v.thresholds.length < MAX_THRESHOLDS ? (
            <Button variant="secondary" size="sm" className="self-start" onClick={() => setV((x) => ({ ...x, thresholds: [...x.thresholds, { percent: "", kbps: "" }] }))}>
              <Plus strokeWidth={1.75} />
              Add threshold
            </Button>
          ) : null}
          <Field id={`${id}-fail`} label="If the limit can't be applied" error={errors.onFail}>
            <Select value={v.onFail} onValueChange={(x) => setV((y) => ({ ...y, onFail: x as "keep" | "block" }))}>
              <SelectTrigger id={`${id}-fail`}>
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">Keep using without limit</SelectItem>
                <SelectItem value="block">Block the package</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </>
      ) : (
        <p className="text-small text-fg-3">No throttling: full speed until the data runs out.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Recurring

function RecurringCard({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  const tenant = t.viewer === "tenant";
  return (
    <EditCard
      t={t}
      title="Recurring"
      step="recurring"
      canEdit={canEdit}
      testId="card-recurring"
      headerExtra={t.recurring && tenant ? <RenewalsSwitch t={t} canEdit={canEdit} /> : null}
      view={<RecurringView t={t} />}
      editor={(p) => <RecurringEditor {...p} />}
    />
  );
}

function RecurringView({ t }: { t: PlanDetail }) {
  const id = useId();
  const today = dateInZone(new Date());
  const [start, setStart] = useState(today);
  if (!t.recurring) return <p className="text-body text-fg-3">Doesn&apos;t renew: one package of {formatPlanData(t.dataBytes)} for {t.validityDays} days.</p>;
  const series = simulateSeries(t.recurring, t.validityDays, /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : today, Number(t.holdPerPackage), 12);
  const more = t.recurring.renewals === null || t.recurring.renewals > 12;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body" data-testid="template-recurring">
        {recurringSummary(t.recurring)}
      </p>
      <p className="text-body font-medium" data-testid="template-commitment">
        {totalCommitment(t.recurring, t.dataBytes, t.validityDays)}
      </p>
      {t.series ? (
        <dl className="grid grid-cols-3 gap-2" aria-label="Series now">
          {[
            ["Renewing", t.series.active],
            ["Ended or stopped", t.series.ended],
            ["Waiting for funds", t.series.waitingForFunds],
          ].map(([label, n]) => (
            <div key={label} className="rounded-control border border-border px-3 py-2">
              <dt className="text-small text-fg-3">{label}</dt>
              <dd className="text-section font-semibold tabular">{n}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {t.renewalsPaused ? (
        <p className="flex items-start gap-2 rounded-control border border-[color-mix(in_oklab,var(--warning)_40%,transparent)] bg-[color-mix(in_oklab,var(--warning)_8%,transparent)] p-2.5 text-small" data-testid="renewals-paused">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.5} />
          <span>
            Renewals are paused for every package of this template{t.viewer === "tenant" ? ` since ${formatDateTime(t.renewalsPaused.at)} by ${t.renewalsPaused.by}. Reason: ${t.renewalsPaused.reason}` : "."}
          </span>
        </p>
      ) : null}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-small font-medium text-fg-2">Timeline and simulation</h3>
          <label htmlFor={`${id}-start`} className="flex items-center gap-2 text-small text-fg-3">
            Simulate from
            <Input id={`${id}-start`} type="date" className="h-8 w-40" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
        </div>
        <ol className="flex max-h-56 flex-col overflow-y-auto rounded-control border border-border" data-testid="series-timeline">
          {series.map((p) => (
            <li key={p.index} className="flex items-center justify-between gap-3 border-b border-border/60 px-3 py-1.5 text-small last:border-0">
              <span className="font-medium">{p.label}</span>
              <span className="tabular text-fg-2">{formatDate(`${p.startsOn}T12:00:00Z`)}</span>
              <span className="tabular">hold {formatMoney(p.hold)}</span>
            </li>
          ))}
          {more ? <li className="px-3 py-1.5 text-small text-fg-3">and so on{t.recurring.renewals === null ? ", until stopped" : ""}</li> : null}
        </ol>
        <p className="mt-1.5 text-small text-fg-3">Each renewal is a new package with a new hold, under the same funding rules.</p>
      </div>
    </div>
  );
}

function RecurringEditor({ v, set, errors }: EditorProps) {
  const id = useId();
  const n = v.renewals.trim() === "" ? null : Number(v.renewals);
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center justify-between gap-3 rounded-control border border-border px-3 py-2 text-body font-medium">
        Recurring
        <Switch checked={v.recurringOn} onCheckedChange={(on) => set("recurringOn", on)} aria-label="Recurring" />
      </label>
      {v.recurringOn ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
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
              <Input id={`${id}-every`} inputMode="numeric" value={v.every} onChange={(e) => set("every", e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field id={`${id}-n`} label="Number of renewals" error={errors.renewals} hint={v.period === "monthly" ? "Empty = until stopped." : undefined}>
              <Input id={`${id}-n`} inputMode="numeric" value={v.renewals} onChange={(e) => set("renewals", e.target.value.replace(/\D/g, ""))} placeholder={v.period === "monthly" ? "Until stopped" : ""} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-body">
            <Checkbox checked={v.carryOver} onCheckedChange={(c) => set("carryOver", c === true)} />
            Carry over unused data
          </label>
          {!errors.every && !errors.renewals ? <p className="rounded-control bg-surface-2/60 px-3 py-2 text-small">{recurringSummary({ period: v.period, every: Number(v.every) || 1, renewals: n, carryOver: v.carryOver })}</p> : null}
        </>
      ) : (
        <p className="text-small text-fg-3">One package; it doesn&apos;t renew.</p>
      )}
    </div>
  );
}

/** "Renewals: running / paused" for every package of the template (admin, reason required). */
function RenewalsSwitch({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  const [asking, setAsking] = useState(false);
  const { run } = useAction();
  const running = !t.renewalsPaused;
  const s = t.series;
  return (
    <>
      <label className="flex items-center gap-2 text-small text-fg-2">
        Renewals: {running ? "running" : "paused"}
        <Switch checked={running} disabled={!canEdit} onCheckedChange={() => setAsking(true)} aria-label="Renewals running" />
      </label>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={running ? `Pause renewals for ${t.name}?` : `Run renewals again for ${t.name}?`}
        description={
          running
            ? `No eSIM gets its next package from this template until renewals run again. This affects ${s?.runningSeries ?? 0} eSIM${s?.runningSeries === 1 ? "" : "s"} across ${s?.resellers ?? 0} reseller${s?.resellers === 1 ? "" : "s"}. Packages running now keep working.`
            : "The eSIMs this pause stopped get their next packages again, each with a new hold. eSIMs stopped one by one stay stopped."
        }
        confirmLabel={running ? "Pause renewals" : "Run renewals"}
        requireReason
        onConfirm={async ({ reason }) => {
          await run(() => catalogueApi.setTemplateRenewals(t.id, !running, reason ?? ""), { success: running ? "Renewals paused" : "Renewals running again" });
        }}
      />
    </>
  );
}

// ------------------------------------------------------------------ Pricing

function PricingSummaryCard({ t }: { t: PlanDetail }) {
  const e = t.estimate;
  return (
    <GlassCard className="flex flex-col gap-3" data-testid="card-pricing-summary">
      <h2 className="text-body font-semibold">Pricing summary</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Detail label="Supplier cost per GB">{perGbRange(t.costPerMb)}</Detail>
        <Detail label={t.recurring ? "Hold per renewal" : "Hold per package"}>
          {formatMoney(t.holdPerPackage)} <span className="text-fg-3">{t.holdOverride ? "(override)" : "(calculated)"}</span>
        </Detail>
      </dl>
      <div className="max-h-40 overflow-y-auto rounded-control border border-border">
        <table className="w-full text-small" aria-label="Price per GB by reseller">
          <tbody>
            <tr className="border-b border-border/60 [&>td]:px-3 [&>td]:py-1.5">
              <td>Retail (direct sales)</td>
              <td className="text-right tabular">{perGbRange(t.retail)}</td>
            </tr>
            {t.resellerPrices.map((r) => (
              <tr key={r.resellerId} className="border-b border-border/60 last:border-0 [&>td]:px-3 [&>td]:py-1.5">
                <td className={cn(!r.allowed && "text-fg-3")}>
                  {r.name}
                  {!r.allowed ? " (not allowed)" : r.status !== "active" ? " (suspended)" : ""}
                </td>
                <td className="text-right tabular">{perGbRange(r.perMb)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {e ? (
        <div className="rounded-control border border-border p-3" data-testid="pricing-estimate">
          <p className="mb-2 flex items-center gap-2 text-small font-medium text-fg-2">
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-fg-3">Estimate</span>
            Full commitment, one eSIM
          </p>
          <dl className="grid grid-cols-3 gap-2 tabular">
            <Detail label="Revenue">{formatMoney(e.revenue)}</Detail>
            <Detail label="Yesim cost">{formatMoney(e.cost)}</Detail>
            <Detail label="Profit">{formatMoney(e.profit)}</Detail>
          </dl>
          <p className="mt-2 text-small text-fg-3">
            {e.packages} package{e.packages === 1 ? "" : "s"}
            {t.recurring?.renewals === null ? " (renews until stopped: 12 shown)" : ""}, all data used on the typical network, at the default markup. Real figures depend on the networks used.
          </p>
        </div>
      ) : null}
    </GlassCard>
  );
}

/** Resellers and assistants: their own price and hold only. */
function ResellerPriceCard({ t }: { t: PlanDetail }) {
  return (
    <GlassCard className="flex flex-col gap-3" data-testid="card-your-price">
      <h2 className="text-body font-semibold">Your price</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Detail label="Price per GB">{perGbRange(t.costPerMb)}</Detail>
        <Detail label={t.recurring ? "Hold per renewal" : "Hold per package"}>{formatMoney(t.holdPerPackage)}</Detail>
      </dl>
      <p className="text-small text-fg-3">You&apos;re billed per MB used, at the price of the network the eSIM uses. The hold is set aside from your wallet when a package starts and released as it&apos;s used.</p>
    </GlassCard>
  );
}
