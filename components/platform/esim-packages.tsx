"use client";

import { Ban, CalendarPlus, MoreHorizontal, PauseCircle, PlayCircle, Plus, Receipt, Trash2, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useAction } from "@/hooks/use-action";
import { esimsApi } from "@/lib/api/esims";
import { formatAxisDate, formatDate } from "@/lib/platform/dates";
import { groupPackages, USED_FIRST_TOOLTIP } from "@/lib/platform/esim-rules";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { isLive } from "@/lib/platform/plan-state";
import { PLAN_STATE } from "@/lib/platform/status";
import type { EsimPlan } from "@/lib/platform/types";
import { formatBytes, formatPlanData } from "@/lib/platform/units";
import { cn } from "@/lib/utils";
import { EmptyState } from "./primitives";
import { EstimatedChip, StatusChip } from "./status-chip";
import { UsageBar } from "./usage";
import { currentLang, localizeName, tr, useI18n } from "@/lib/i18n";

const pkg = (n: string) => localizeName(currentLang(), n);
/** "Month 4 of 6" / "Month 4". */
const stepText = (r: NonNullable<EsimPlan["renewal"]>) =>
  r.total ? tr("{unit} {index} of {total}", { unit: tr(PERIOD_UNIT[r.period]), index: r.index, total: r.total }) : tr("{unit} {index}", { unit: tr(PERIOD_UNIT[r.period]), index: r.index });

export type PackageHandlers = {
  onExtend?: (p: EsimPlan) => void;
  onAddData?: (p: EsimPlan) => void;
  onBlock?: (p: EsimPlan) => void;
  onDelete?: (p: EsimPlan) => void;
  onExplain: (p: EsimPlan) => void;
};

const PERIOD_UNIT = { daily: "Day", weekly: "Week", monthly: "Month" } as const;
const ACTIVATION = { now: "Activated at sale", first_use: "Starts on first use", date: "Starts on a set date" } as const;

/** Packages tab: the package in use, the other current packages, then the history (spec: eSIM page). */
export function PackagesView({ plans, eol, handlers }: { plans: EsimPlan[]; eol: boolean; handlers: PackageHandlers }) {
  const { t } = useI18n();
  if (!plans.length) return <EmptyState illustration="sim" title="No packages" description="Assign a package to start using data." />;
  const { current, others, history } = groupPackages(plans);
  return (
    <div className="flex flex-col gap-6" data-testid="packages-view">
      {current ? <CurrentPackageCard p={current} eol={eol} handlers={handlers} /> : null}
      {others.length ? (
        <section className="flex flex-col gap-2" aria-labelledby="other-packages">
          <h2 id="other-packages" className="text-body font-semibold">
            {t("Other packages")} <span className="font-normal text-fg-3">· {others.length}</span>
          </h2>
          <ul className="glass-card divide-y divide-border overflow-hidden" data-testid="other-packages">
            {others.map((p) => (
              <OtherRow key={p.id} p={p} eol={eol} handlers={handlers} />
            ))}
          </ul>
        </section>
      ) : null}
      {history.length ? (
        <section className="flex flex-col gap-2" aria-labelledby="package-history">
          <h2 id="package-history" className="text-body font-semibold">
            {t("History")} <span className="font-normal text-fg-3">· {history.length}</span>
          </h2>
          <ul className="glass-card divide-y divide-border overflow-hidden" data-testid="package-history">
            {history.map((p) => (
              <HistoryRow key={p.id} p={p} eol={eol} handlers={handlers} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function UsedFirstTag() {
  const { t } = useI18n();
  return (
    <Tooltip content={USED_FIRST_TOOLTIP}>
      <span tabIndex={0} className="inline-flex h-5 cursor-help items-center rounded-full border border-primary/50 bg-primary/10 px-2 text-[11px] font-medium text-primary" data-testid="used-first">
        {t("Used first")}
      </span>
    </Tooltip>
  );
}

/** "Month 4 of 6 · renews 20 Dec · 2 left", "Month 4 · renews 20 Dec, until stopped", "renewals stopped". */
export function renewalSummary(r: NonNullable<EsimPlan["renewal"]>): string {
  const head = stepText(r);
  if (r.status === "stopped") return `${head} · ${tr("future renewals stopped")}`;
  if (r.status === "paused") return `${head} · ${tr("Paused: no credit")}`;
  if (r.status === "finished" || (r.total !== null && r.index >= r.total)) return `${head} · ${tr("last package")}`;
  const when = r.nextOn ? tr("renews {date}", { date: formatAxisDate(r.nextOn) }) : tr("renews when this package starts");
  const left = r.total !== null ? r.total - r.index : null;
  return left === null ? tr("{head} · {when}, until stopped", { head, when }) : tr("{head} · {when} · {n} left", { head, when, n: left });
}

function RenewalTimeline({ r }: { r: NonNullable<EsimPlan["renewal"]> }) {
  // a series that renews until stopped shows the months so far and the next one
  const steps = r.total !== null ? Math.min(r.total, 24) : Math.min(r.index + 1, 24);
  return (
    <span className="flex flex-wrap items-center gap-1" role="img" aria-label={stepText(r)}>
      {Array.from({ length: steps }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-1.5 w-5 rounded-full",
            i + 1 < r.index ? "bg-fg-3/60" : i + 1 === r.index ? "bg-primary-solid" : r.status === "running" ? "border border-border-strong" : "border border-dashed border-border",
          )}
        />
      ))}
    </span>
  );
}

/** The row menu: block, extend, add data, delete (admins), renewals, "How was this charged?". */
function PackageMenu({ p, eol, handlers, renewals = true }: { p: EsimPlan; eol: boolean; handlers: PackageHandlers; renewals?: boolean }) {
  const { run } = useAction();
  const { t } = useI18n();
  const setRenewals = (action: "stop" | "resume") => run(() => esimsApi.setRenewals(p.renewal!.id, action), { success: action === "stop" ? t("Future renewals stopped") : t("Renewals resumed") });
  // a package stopped for no credit can't get more data until the credit is back
  const running = isLive(p.state) && p.state !== "stopped_no_credit";
  const h = handlers;
  const items: { label: string; icon: typeof Ban; onSelect: () => void; destructive?: boolean }[] = [];
  if (charged(p) > 0) items.push({ label: "How was this charged?", icon: Receipt, onSelect: () => h.onExplain(p) });
  if (!eol && (running || p.state === "expired") && h.onExtend) items.push({ label: "Extend expiry", icon: CalendarPlus, onSelect: () => h.onExtend!(p) });
  if (!eol && running && h.onAddData) items.push({ label: "Add data", icon: Plus, onSelect: () => h.onAddData!(p) });
  if (!eol && (running || p.state === "blocked_by_admin") && h.onBlock) items.push({ label: p.state === "blocked_by_admin" ? "Unblock package" : "Block package", icon: p.state === "blocked_by_admin" ? Unlock : Ban, onSelect: () => h.onBlock!(p) });
  if (renewals && !eol && p.renewal?.canControl && p.renewal.status === "running") items.push({ label: "Stop future renewals", icon: PauseCircle, onSelect: () => setRenewals("stop") });
  if (renewals && !eol && p.renewal?.canControl && p.renewal.status === "stopped") items.push({ label: "Resume renewals", icon: PlayCircle, onSelect: () => setRenewals("resume") });
  if (!eol && isLive(p.state) && h.onDelete) items.push({ label: "Delete package", icon: Trash2, onSelect: () => h.onDelete!(p), destructive: true });
  if (!items.length) return <span className="size-8" aria-hidden="true" />;
  const firstDestructive = items.findIndex((x) => x.destructive);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("Actions for {name}", { name: pkg(p.name) })}>
          <MoreHorizontal strokeWidth={1.5} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((it, i) => (
          <span key={it.label}>
            {i === firstDestructive && i > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem destructive={it.destructive} onSelect={it.onSelect}>
              <it.icon strokeWidth={1.5} />
              {it.label}
            </DropdownMenuItem>
          </span>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the package has been charged so far (final + estimated), taken from the owner's credit. */
const charged = (p: EsimPlan) => toNumber(p.charges.final) + toNumber(p.charges.estimated);

function Charged({ p, onExplain }: { p: EsimPlan; onExplain: (p: EsimPlan) => void }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {charged(p) > 0 ? (
        <button onClick={() => onExplain(p)} className="tabular text-primary underline-offset-4 hover:underline" aria-label={t("How was {name} charged?", { name: pkg(p.name) })}>
          {formatMoney(charged(p))}
        </button>
      ) : (
        <span className="tabular">{formatMoney(0)}</span>
      )}
      {toNumber(p.charges.estimated) > 0 ? <EstimatedChip className="h-5 text-[11px]" /> : null}
    </span>
  );
}

function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-small text-fg-3">{tr(label)}</dt>
      <dd className="min-w-0 text-body">{children}</dd>
    </div>
  );
}

function startText(p: EsimPlan) {
  if (p.state === "pending_first_use") return p.activation === "date" && p.activationDate ? tr("Starts {date}", { date: formatDate(p.activationDate) }) : tr(ACTIVATION[p.activation]);
  return p.expiresAt ? tr("Expires {date}", { date: formatDate(p.expiresAt) }) : tr("No expiry yet");
}

function CurrentPackageCard({ p, eol, handlers }: { p: EsimPlan; eol: boolean; handlers: PackageHandlers }) {
  const { run, pending } = useAction();
  const { t } = useI18n();
  const pct = Math.min(100, Math.round((p.usedBytes / Math.max(1, p.limitBytes)) * 100));
  const r = p.renewal;
  return (
    <section className="glass-card flex flex-col gap-5 p-5" aria-label={t("Current package")} data-testid="current-package">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-small text-fg-3">{t("Current package")}</p>
          <h2 className="flex flex-wrap items-center gap-2 text-section font-semibold">
            <span className="min-w-0 break-words">{pkg(p.name)}</span>
            <StatusChip status={PLAN_STATE[p.state]} className="h-5 text-[11px]" />
            <UsedFirstTag />
          </h2>
        </div>
        <div className="flex items-center gap-1">
          {!eol && r?.canControl && r.status === "running" ? (
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => run(() => esimsApi.setRenewals(r.id, "stop"), { success: t("Future renewals stopped") })}>
              <PauseCircle strokeWidth={1.5} />
              Stop renewals
            </Button>
          ) : !eol && r?.canControl && r.status === "stopped" ? (
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => run(() => esimsApi.setRenewals(r.id, "resume"), { success: t("Renewals resumed") })}>
              <PlayCircle strokeWidth={1.5} />
              Resume renewals
            </Button>
          ) : null}
          <PackageMenu p={p} eol={eol} handlers={handlers} renewals={false} />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
        <Fact label="Data used" className="col-span-2 lg:col-span-1">
          <span className="flex flex-col gap-2">
            <span className="flex items-baseline justify-between gap-3 tabular">
              <span>
                {formatBytes(p.usedBytes)} <span className="text-fg-3">{t("of {limit}", { limit: formatPlanData(p.limitBytes) })}</span>
              </span>
              <span className="font-semibold" data-testid="current-pct">
                {pct}%
              </span>
            </span>
            <UsageBar used={p.usedBytes} limit={p.limitBytes} />
          </span>
        </Fact>
        <Fact label={p.state === "pending_first_use" ? "Starts" : "Expires"}>{p.state === "pending_first_use" ? (p.activation === "date" && p.activationDate ? formatDate(p.activationDate) : t(ACTIVATION[p.activation].replace(/^Starts /, ""))) : formatDate(p.expiresAt)}</Fact>
        <Fact label="Charged so far">
          <Charged p={p} onExplain={handlers.onExplain} />
        </Fact>
        <Fact label="Paid from">
          <span>{t("The owner's credit")}</span>
          {p.state === "stopped_no_credit" ? <span className="block text-small text-danger">{t("Stopped until a top-up")}</span> : <span className="block text-small text-fg-3">{t("per MB, as it's used")}</span>}
        </Fact>
      </dl>

      {r ? (
        <div className="flex flex-col gap-2 border-t border-border pt-4" data-testid="renewal-line">
          <p className="text-small text-fg-2">{renewalSummary(r)}</p>
          <RenewalTimeline r={r} />
        </div>
      ) : null}
    </section>
  );
}

function OtherRow({ p, eol, handlers }: { p: EsimPlan; eol: boolean; handlers: PackageHandlers }) {
  const { t } = useI18n();
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto]">
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="truncate font-medium">{pkg(p.name)}</span>
        <StatusChip status={PLAN_STATE[p.state]} className="h-5 text-[11px]" />
      </span>
      <span className="hidden text-small text-fg-2 md:block">
        {p.renewal ? `${t(PERIOD_UNIT[p.renewal.period])} ${p.renewal.index} · ` : ""}
        {p.renewal?.status === "paused" ? `${t("renewals paused")} · ` : ""}
        {p.state === "active" ? t("{used} of {limit}", { used: formatBytes(p.usedBytes), limit: formatPlanData(p.limitBytes) }) : startText(p)}
      </span>
      <span className="text-right text-small tabular">
        {p.state === "stopped_no_credit" ? (
          <span className="text-danger">{t("Stopped: no credit")}</span>
        ) : (
          <>
            <span className="text-fg-3">{t("Charged")} </span>
            {formatMoney(charged(p))}
          </>
        )}
      </span>
      <PackageMenu p={p} eol={eol} handlers={handlers} />
    </li>
  );
}

function HistoryRow({ p, eol, handlers }: { p: EsimPlan; eol: boolean; handlers: PackageHandlers }) {
  const { t } = useI18n();
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 px-4 py-2.5 text-small md:grid-cols-[minmax(0,1.3fr)_4.5rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)_auto]" data-testid="history-row">
      <span className="truncate text-body">{pkg(p.name)}</span>
      <span className="hidden text-fg-2 md:block">{p.renewal ? `${t(PERIOD_UNIT[p.renewal.period])} ${p.renewal.index}` : ""}</span>
      <span className="hidden truncate whitespace-nowrap text-fg-2 md:block">
        {t(p.state === "expired" ? (p.usedBytes >= p.limitBytes ? "Used up" : "Expired") : "Ended")} {p.expiresAt ? formatDate(p.expiresAt) : ""}
      </span>
      <span className="hidden tabular text-fg-2 md:block">
        {formatBytes(p.usedBytes)} <span className="text-fg-3">{t("of {limit}", { limit: formatPlanData(p.limitBytes) })}</span>
      </span>
      <span className="text-right">
        <Charged p={p} onExplain={handlers.onExplain} />
      </span>
      <PackageMenu p={p} eol={eol} handlers={handlers} />
    </li>
  );
}
