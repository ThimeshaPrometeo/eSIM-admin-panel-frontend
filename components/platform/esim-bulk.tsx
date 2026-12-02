"use client";

import { useId, useState } from "react";
import { FileDown, PauseCircle, PlayCircle, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatform } from "@/contexts/platform-context";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { errorMessage } from "@/lib/api/errors";
import { esimsApi } from "@/lib/api/esims";
import { bulkEligibility, groupReasons, type BulkAction } from "@/lib/platform/esim-rules";
import { formatMoney } from "@/lib/platform/money";
import type { BulkResult, Esim } from "@/lib/platform/types";
import { cn } from "@/lib/utils";
import { useI18n, type T } from "@/lib/i18n";

/** A skip or failure reason in the interface language (rules and server give English). */
function reasonText(t: T, s: string): string {
  const m = /^This is an (.+) eSIM; the template is (.+)$/.exec(s);
  return m ? t("This is an {sponsor} eSIM; the template is {template}", { sponsor: m[1]!, template: m[2]! }) : t(s);
}

/** The bar above the eSIM list while rows are selected (spec: bulk actions). */
export function EsimBulkBar({
  count,
  pageIds,
  allIds,
  selected,
  onSelect,
  onAction,
  canManage,
  canSell,
}: {
  count: number;
  pageIds: string[];
  allIds: string[];
  selected: ReadonlySet<string>;
  onSelect: (ids: Set<string>) => void;
  onAction: (a: BulkAction | "export") => void;
  canManage: boolean;
  canSell: boolean;
}) {
  const wholePage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const all = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const { t } = useI18n();
  return (
    <div role="region" aria-label={t("Bulk actions")} className="glass-card flex flex-col gap-3 !rounded-control px-4 py-3 lg:flex-row lg:items-center lg:justify-between" data-testid="bulk-bar">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
        <span className="font-medium tabular" aria-live="polite">
          {t("{n} selected", { n: count })}
        </span>
        {wholePage && !all && allIds.length > pageIds.length ? (
          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => onSelect(new Set(allIds))}>
            {t("Select all {n} matching the filters", { n: allIds.length })}
          </Button>
        ) : all && allIds.length > pageIds.length ? (
          <span className="text-small text-fg-2">{t("All {n} matching the filters", { n: allIds.length })}</span>
        ) : null}
        <Button variant="ghost" size="sm" onClick={() => onSelect(new Set())}>
          <X strokeWidth={1.5} />
          Clear
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => onAction("suspend")}>
              <PauseCircle strokeWidth={1.5} />
              Suspend
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onAction("reactivate")}>
              <PlayCircle strokeWidth={1.5} />
              Reactivate
            </Button>
          </>
        ) : null}
        {canSell ? (
          <Button variant="secondary" size="sm" onClick={() => onAction("assign")}>
            <Plus strokeWidth={1.5} />
            Assign package
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" onClick={() => onAction("export")}>
          <FileDown strokeWidth={1.5} />
          Export selected
        </Button>
      </div>
    </div>
  );
}

function SkippedList({ skipped }: { skipped: { reason: string }[] }) {
  const { t } = useI18n();
  if (!skipped.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-small text-fg-2" data-testid="skipped-reasons">
      {groupReasons(skipped).map((g) => (
        <li key={g.reason}>
          <span className="tabular text-fg">{g.count}</span> {t("skipped: {reason}", { reason: reasonText(t, g.reason) })}
        </li>
      ))}
    </ul>
  );
}

/** Done / skipped / failed with reasons, after a bulk action. */
export function BulkResultView({ result, doneText }: { result: BulkResult; doneText: (n: number) => string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4" data-testid="bulk-result">
      <dl className="grid grid-cols-3 gap-3">
        {(
          [
            ["Done", result.done.length, "text-accent"],
            ["Skipped", result.skipped.length, "text-fg-2"],
            ["Failed", result.failed.length, result.failed.length ? "text-danger" : "text-fg-2"],
          ] as const
        ).map(([label, n, tone]) => (
          <div key={label} className="rounded-control border border-border px-3 py-2">
            <dt className="text-small text-fg-3">{t(label)}</dt>
            <dd className={cn("text-section font-semibold tabular", tone)}>{n}</dd>
          </div>
        ))}
      </dl>
      {result.done.length ? (
        <p className="text-small text-fg-2">
          {doneText(result.done.length)}
          {result.done.some((d) => d.note) ? `; ${result.done.filter((d) => d.note).length} ${t(result.done.filter((d) => d.note)[0]!.note!).toLowerCase()}` : ""}.
        </p>
      ) : null}
      {[...result.skipped.map((x) => ({ ...x, kind: "Skipped" })), ...result.failed.map((x) => ({ ...x, kind: "Failed" }))].length ? (
        <ul className="flex max-h-48 flex-col gap-1.5 overflow-y-auto text-small">
          {[...result.failed.map((x) => ({ ...x, kind: "Failed" as const })), ...result.skipped.map((x) => ({ ...x, kind: "Skipped" as const }))].map((x) => (
            <li key={`${x.kind}-${x.id}`} className="flex flex-wrap gap-x-2">
              <span className={x.kind === "Failed" ? "text-danger" : "text-fg-3"}>{t(x.kind)}</span>
              <span className="font-medium">{x.name}</span>
              <span className="text-fg-2">{reasonText(t, x.reason)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const STATUS_COPY = {
  suspend: {
    title: "Suspend",
    one: "{n} eSIM suspended",
    many: "{n} eSIMs suspended",
    ask: ["Suspend {n} eSIM?", "Suspend {n} eSIMs?"],
    will: "{n} will be suspended",
    button: "Suspend eSIMs",
    note: "Data stops at once. Running packages keep their data; nothing is charged while suspended.",
  },
  reactivate: {
    title: "Reactivate",
    one: "{n} eSIM reactivated",
    many: "{n} eSIMs reactivated",
    ask: ["Reactivate {n} eSIM?", "Reactivate {n} eSIMs?"],
    will: "{n} will be reactivated",
    button: "Reactivate eSIMs",
    note: "Data works again on their current packages.",
  },
} as const;

/** Suspend or reactivate the selected eSIMs: how many change, how many are skipped and why, then the result. */
export function BulkStatusDialog({ action, esims, onOpenChange }: { action: "suspend" | "reactivate" | null; esims: Esim[]; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={!!action} onOpenChange={onOpenChange}>
      <DialogContent>{action ? <BulkStatusForm key={action} action={action} esims={esims} onClose={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function BulkStatusForm({ action, esims, onClose }: { action: "suspend" | "reactivate"; esims: Esim[]; onClose: () => void }) {
  const id = useId();
  const { me, refresh } = usePlatform();
  const { eligible, skipped } = bulkEligibility(me, esims, action);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copy = STATUS_COPY[action];
  const { t } = useI18n();
  if (result)
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("{action}: result", { action: t(copy.title) })}</DialogTitle>
          <DialogDescription>Each eSIM is recorded in the audit log.</DialogDescription>
        </DialogHeader>
        <BulkResultView result={result} doneText={(n) => t(n === 1 ? copy.one : copy.many, { n })} />
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </>
    );
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(copy.ask[eligible.length === 1 ? 0 : 1], { n: eligible.length })}</DialogTitle>
        <DialogDescription>{copy.note}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <p className="text-body" data-testid="bulk-summary">
          {t(copy.will, { n: eligible.length })}
          {skipped.length ? `; ${t("{n} skipped", { n: skipped.length })}` : null}
          .
        </p>
        <SkippedList skipped={skipped} />
        <Field id={`${id}-r`} label="Reason (optional)" hint="Kept in the audit log for each eSIM.">
          <Textarea id={`${id}-r`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={action === "suspend" ? "e.g. Phones reported lost" : "e.g. Customer paid"} />
        </Field>
        {error ? <p className="text-small text-danger">{error}</p> : null}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant={action === "suspend" ? "destructive" : "primary"}
          disabled={!eligible.length || busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const r = await esimsApi.bulkSetStatus(
                esims.map((e) => e.id),
                { action, reason },
              );
              setResult(r);
              refresh();
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {copy.button}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Assign the same package template to the selected eSIMs: expected cost, the credit, who's skipped. */
export function BulkAssignDialog({ open, esims, onOpenChange }: { open: boolean; esims: Esim[]; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">{open ? <BulkAssignForm esims={esims} onClose={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function BulkAssignForm({ esims, onClose }: { esims: Esim[]; onClose: () => void }) {
  const id = useId();
  const { refresh } = usePlatform();
  const { data: catalogue } = useResource(() => catalogueApi.listPlansCatalogue(), ["catalogue"]);
  const [planKey, setPlanKey] = useState<string | null>(null);
  const [activation, setActivation] = useState<"first_use" | "now">("first_use");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(() => `bulk-${crypto.randomUUID()}`);
  const { t, name } = useI18n();
  const plan = (catalogue ?? []).find((p) => `${p.planId}:${p.resellerPlanId ?? ""}` === planKey) ?? null;
  const ids = esims.map((e) => e.id);
  const preview = useResource(() => esimsApi.bulkAssignPreview(ids, plan!.planId), [plan?.planId, ids.join(",")], !!plan);

  if (result)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Assign package: result</DialogTitle>
          <DialogDescription>One order per eSIM, each recorded in the audit log.</DialogDescription>
        </DialogHeader>
        <BulkResultView result={result} doneText={(n) => t(n === 1 ? "{n} eSIM got {name}" : "{n} eSIMs got {name}", { n, name: plan ? name(plan.name) : t("the package") })} />
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </>
    );

  const p = preview.data;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(esims.length === 1 ? "Assign a package to {n} eSIM" : "Assign a package to {n} eSIMs", { n: esims.length })}</DialogTitle>
        <DialogDescription>The same template on each. Nothing is reserved: each eSIM&apos;s usage is charged per MB from your credit as it&apos;s used.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <Field id={`${id}-p`} label="Package template">
          <Select value={planKey ?? undefined} onValueChange={setPlanKey}>
            <SelectTrigger id={`${id}-p`} aria-label="Package template">
              <SelectValue placeholder="Choose a template" />
            </SelectTrigger>
            <SelectContent>
              {(catalogue ?? []).map((c) => (
                <SelectItem key={`${c.planId}:${c.resellerPlanId ?? ""}`} value={`${c.planId}:${c.resellerPlanId ?? ""}`}>
                  {t("{name} · {sponsor} · typical {amount}", { name: name(c.name), sponsor: c.sponsor, amount: formatMoney(c.total.typical) })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id={`${id}-a`} label="Starts">
          <Select value={activation} onValueChange={(v) => setActivation(v as "first_use" | "now")}>
            <SelectTrigger id={`${id}-a`} aria-label="Starts">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="first_use">On first use</SelectItem>
              <SelectItem value="now">Now</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {plan ? (
          p ? (
            <div className="flex flex-col gap-2 rounded-control border border-border bg-surface-2/50 px-4 py-3" data-testid="bulk-assign-preview">
              <p className="text-body">
                {t(p.eligible === 1 ? "{n} eSIM gets {name}" : "{n} eSIMs get {name}", { n: p.eligible, name: name(plan.name) })}
                {p.skipped.length ? `; ${t("{n} skipped", { n: p.skipped.length })}` : null}
                .
              </p>
              <p className="text-small text-fg-2">
                {t("Expected cost {total} ({each} each) · credit {credit}", { total: formatMoney(p.expectedTotal), each: formatMoney(p.expectedEach), credit: formatMoney(p.credit) })}
              </p>
              {p.stopped ? <p className="text-small text-danger">{t("The credit has run out: new packages are blocked until a top-up is approved.")}</p> : null}
              <SkippedList skipped={p.skipped} />
            </div>
          ) : (
            <Skeleton className="h-24" />
          )
        ) : null}
        {error ? <p className="text-small text-danger">{error}</p> : null}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={!plan || !p || !p.eligible || p.stopped || busy}
          onClick={async () => {
            if (!plan) return;
            setBusy(true);
            setError(null);
            try {
              const r = await esimsApi.bulkAssignPackage(ids, { planId: plan.planId, resellerPlanId: plan.resellerPlanId, activation: { mode: activation } }, key);
              setResult(r);
              refresh();
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t(p?.eligible === 1 ? "Assign to {n} eSIM" : "Assign to {n} eSIMs", { n: p?.eligible ?? 0 })}
        </Button>
      </DialogFooter>
    </>
  );
}
