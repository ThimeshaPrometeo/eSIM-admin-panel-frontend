"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronRight, Info, OctagonAlert, SlidersHorizontal } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { countryFlag } from "@/lib/platform/coverage";
import { DEFAULT_TIME_ZONE } from "@/lib/platform/dates";
import { customPeriod, periodFor, type Period, type PeriodPreset } from "@/lib/platform/period";
import type { AttentionItem, OverviewOptions, RunwayLevel, Trend } from "@/lib/platform/types";
import { numberLocale, useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { FilterSelect, ResellerSelect } from "./fields";

/*
 * Pieces of the dashboard (spec 8.1, redesign 2026-11). Plain components: the
 * page decides scope and layout (dashboard-client.tsx).
 */

// ------------------------------------------------------------------ format

const GB = 1024 ** 3;
// in the interface language: "€1,234" / "1.234 €"
const eurFmt = (digits: number) => new Intl.NumberFormat(numberLocale(), { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits });
/** A plain number in the interface language ("1,234.5" / "1.234,5"). */
export const num = (n: number, maxDigits = 0) => n.toLocaleString(numberLocale(), { maximumFractionDigits: maxDigits });
export const eur0 = (n: number) => eurFmt(0).format(Math.round(n));
export const eur2 = (n: number) => eurFmt(2).format(n);
/** "€9.5k" / "9,5k €": thousands with one decimal (axes and short notes). */
export const eurK = (n: number) => (numberLocale() === "en-GB" ? `€${num(n / 1000, 1)}k` : `${num(n / 1000, 1)}k €`);
/** A small euro amount with up to `digits` decimals (axis ticks). */
export const eurUpTo = (n: number, digits: number) => (numberLocale() === "en-GB" ? `€${num(n, digits)}` : `${num(n, digits)} €`);
export const gb = (bytes: number) => {
  const v = bytes / GB;
  return v >= 1000 ? `${num(v / 1024, 2)} TB` : `${num(v, v < 10 ? 2 : v < 100 ? 1 : 0)} GB`;
};
export const pct = (n: number) => `${num(n, 1)}%`;
const delta = (t: Trend) => (t.previous !== null && t.previous !== 0 ? (t.value - t.previous) / Math.abs(t.previous) : null);

// ------------------------------------------------------------------ shells

/** A dashboard panel: title, optional control, and a body that fills the rest. */
export function Panel({ title, action, children, className, bodyClassName }: { title: string; action?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("glass-card flex min-h-0 min-w-0 flex-col overflow-hidden p-3.5 pb-3", className)}>
      <header className="mb-2 flex min-w-0 items-center justify-between gap-2">
        <h2 id={id} className="truncate text-body font-semibold">
          {title}
        </h2>
        {action}
      </header>
      <div className={cn("flex min-h-0 flex-1 flex-col", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Small segmented switch. */
export function Seg<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: readonly (readonly [V, string])[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full border border-border p-0.5">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "h-6 whitespace-nowrap rounded-full px-1.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
            value === v ? "bg-surface-3 text-fg" : "text-fg-2 hover:text-fg",
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

// -------------------------------------------------------------- filter bar

export type OverviewFilters = { period: Period; compare: boolean; resellerId: string | null; iso2: string | null; networkId: string | null; planId: string | null };

export const DEFAULT_PRESET: Exclude<PeriodPreset, "custom" | "year"> = "30d";
export const defaultFilters = (): OverviewFilters => ({ period: periodFor(DEFAULT_PRESET), compare: true, resellerId: null, iso2: null, networkId: null, planId: null });

const PRESETS: [Exclude<PeriodPreset, "year">, string][] = [
  ["today", "Today"],
  ["7d", "7 days"],
  ["30d", "30 days"],
  ["month", "This month"],
  ["last_month", "Last month"],
  ["custom", "Custom"],
];

/** Period presets, compare toggle and filters; everything applies at once. */
export function OverviewFilterBar({
  value,
  onChange,
  options,
  tenant,
}: {
  value: OverviewFilters;
  onChange: (f: OverviewFilters) => void;
  options: OverviewOptions | null;
  /** Admin and staff also filter by reseller. */
  tenant: boolean;
}) {
  const id = useId();
  const { t, country, name } = useI18n();
  const set = (patch: Partial<OverviewFilters>) => onChange({ ...value, ...patch });
  const p = value.period;
  const active = [value.resellerId, value.iso2, value.networkId, value.planId].filter(Boolean).length;
  const dirty = active > 0 || p.preset !== DEFAULT_PRESET || !value.compare;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label={t("Dashboard filters")}>
      <div role="radiogroup" aria-label={t("Period")} className="inline-flex h-8 max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-border bg-surface-1/60 p-0.5 [scrollbar-width:none]">
        {PRESETS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={p.preset === k}
            onClick={() => set({ period: k === "custom" ? customPeriod(p.from, p.to) : periodFor(k) })}
            className={cn(
              "h-7 whitespace-nowrap rounded-full px-2.5 text-small font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
              p.preset === k ? "bg-surface-3 text-fg" : "text-fg-2 hover:text-fg",
            )}
          >
            {t(l)}
          </button>
        ))}
      </div>
      {p.preset === "custom" ? (
        <span className="flex items-center gap-1.5">
          <Input type="date" aria-label={t("From")} className="h-8 w-[136px]" value={p.from} max={p.to} onChange={(e) => e.target.value && set({ period: customPeriod(e.target.value, p.to) })} />
          <span className="text-small text-fg-3">{t("to")}</span>
          <Input type="date" aria-label={t("To")} className="h-8 w-[136px]" value={p.to} min={p.from} onChange={(e) => e.target.value && set({ period: customPeriod(p.from, e.target.value) })} />
        </span>
      ) : null}
      <span className="text-small text-fg-3" title={t("Days run midnight to midnight in this time zone")}>
        {DEFAULT_TIME_ZONE}
      </span>
      <label htmlFor={`${id}-cmp`} className="flex items-center gap-2 text-small text-fg-2">
        <Switch id={`${id}-cmp`} checked={value.compare} onCheckedChange={(compare) => set({ compare })} />
        {t("Compare with previous period")}
      </label>
      <div className="ml-auto flex items-center gap-2">
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-small font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                active ? "border-primary/60 text-fg" : "border-border text-fg-2 hover:text-fg",
              )}
            >
              <SlidersHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              {t("Filters")}
              {active ? <span className="rounded-full bg-primary-solid px-1.5 text-[11px] leading-[18px] text-on-solid tabular">{active}</span> : null}
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={8} className="glass-pop z-50 flex w-[300px] flex-col gap-3 rounded-card p-4 outline-none [&_button[role=combobox]]:h-9 [&_button[role=combobox]]:w-full">
              <p className="text-small font-semibold text-fg">{t("Narrow the dashboard")}</p>
              {tenant ? (
                <FilterRow label={t("Reseller")}>
                  <ResellerSelect value={value.resellerId} onChange={(resellerId) => set({ resellerId })} all={t("All resellers")} className="sm:w-full" />
                </FilterRow>
              ) : null}
              <FilterRow label={t("Country")}>
                <FilterSelect label={t("Country")} value={value.iso2} onChange={(iso2) => set({ iso2 })} all={t("All countries")} options={(options?.countries ?? []).map((c) => ({ value: c.iso2, label: country(c.iso2, c.name) }))} className="sm:w-full" />
              </FilterRow>
              <FilterRow label={t("Network")}>
                <FilterSelect label={t("Network")} value={value.networkId} onChange={(networkId) => set({ networkId })} all={t("All networks")} options={(options?.networks ?? []).map((n) => ({ value: n.id, label: n.label }))} className="sm:w-full" />
              </FilterRow>
              <FilterRow label={t("Package template")}>
                <FilterSelect label={t("Plan")} value={value.planId} onChange={(planId) => set({ planId })} all={t("All plans")} options={(options?.plans ?? []).map((x) => ({ value: x.id, label: name(x.name) }))} className="sm:w-full" />
              </FilterRow>
              <Popover.Arrow className="fill-[var(--glass-strong)]" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {dirty ? (
          <button type="button" onClick={() => onChange(defaultFilters())} className="rounded px-1 text-small font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary">
            {t("Clear")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-medium text-fg-3">{label}</span>
      {children}
    </div>
  );
}

// -------------------------------------------------------------------- KPIs

function DeltaBadge({ t, goodWhenUp = true }: { t: Trend; goodWhenUp?: boolean }) {
  const { t: tr } = useI18n();
  const d = delta(t);
  if (d === null) return null;
  const up = d >= 0;
  const good = up === goodWhenUp;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] font-medium tabular", Math.abs(d) < 0.005 ? "text-fg-3" : good ? "text-accent" : "text-warning")} title={tr("Compared with the previous period")}>
      <Icon aria-hidden="true" className="size-3.5" strokeWidth={2} />
      <span className="sr-only">{tr(up ? "up" : "down")} </span>
      {num(Math.abs(d * 100), Math.abs(d) < 0.1 ? 1 : 0)}%
    </span>
  );
}

const LEVEL_TEXT: Record<RunwayLevel, string> = { ok: "text-fg-3", warning: "text-warning", critical: "text-danger" };
const LEVEL_DOT: Record<RunwayLevel, string> = { ok: "bg-accent", warning: "bg-warning", critical: "bg-danger" };
const LEVEL_WORD: Record<RunwayLevel, string> = { ok: "", warning: "Low: ", critical: "Critical: " };

/**
 * A slim KPI: label and trend on one line, the value below with an optional
 * short note beside it (margin, days left). Detail goes in `title` (hover).
 * With `level` the tile shows a status dot and colours the note.
 */
export function KpiTile({
  label,
  value,
  trend,
  goodWhenUp,
  note,
  level,
  href,
  title,
  loading,
  className,
}: {
  label: string;
  value: string;
  trend?: Trend;
  goodWhenUp?: boolean;
  note?: string;
  level?: RunwayLevel;
  href?: string;
  title?: string;
  loading?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const body = (
    <>
      <span className="flex min-w-0 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-small text-fg-2">
          {level ? <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", LEVEL_DOT[level])} /> : null}
          {label}
        </span>
        {trend && !loading ? <DeltaBadge t={trend} goodWhenUp={goodWhenUp} /> : null}
      </span>
      {loading ? (
        <Skeleton className="h-6 w-20" />
      ) : (
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-[20px] font-semibold leading-6 tracking-[-0.02em] tabular">{value}</span>
          {note ? (
            <span className={cn("shrink-0 truncate text-[11px]", level ? LEVEL_TEXT[level] : "text-fg-3")}>
              {level ? <span className="sr-only">{t(LEVEL_WORD[level])}</span> : null}
              {note}
            </span>
          ) : null}
        </span>
      )}
    </>
  );
  const cls = cn(
    "glass-card flex min-w-0 flex-col justify-center gap-1 px-3 py-2",
    level === "warning" && "bg-[color-mix(in_oklch,var(--warning)_7%,var(--glass))]",
    level === "critical" && "bg-[color-mix(in_oklch,var(--danger)_9%,var(--glass))]",
    className,
  );
  return href ? (
    <Link href={href} title={title} className={cn(cls, "glass-card-interactive focus-visible:outline-2 focus-visible:outline-primary")}>
      {body}
    </Link>
  ) : (
    <div className={cls} title={title}>
      {body}
    </div>
  );
}

// ---------------------------------------------------------- needs attention

const TONE_ICON = { info: Info, warning: AlertTriangle, danger: OctagonAlert } as const;
const TONE_CLASS = { info: "text-primary", warning: "text-warning", danger: "text-danger" } as const;

/** The list of things to act on; "All clear" when empty. */
export function AttentionList({ items }: { items: AttentionItem[] }) {
  const { t } = useI18n();
  if (items.length === 0)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-center">
        <CheckCircle2 aria-hidden="true" className="size-6 text-accent" strokeWidth={1.5} />
        <p className="text-body font-medium">{t("All clear")}</p>
        <p className="text-small text-fg-3">{t("Nothing is waiting for you.")}</p>
      </div>
    );
  return (
    <ul className="-mx-1.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
      {items.map((a) => {
        const Icon = TONE_ICON[a.tone];
        return (
          <li key={a.key}>
            <Link href={a.href} className="group flex items-center gap-2.5 rounded-control px-1.5 py-1.5 transition-colors hover:bg-surface-3/50 focus-visible:outline-2 focus-visible:outline-primary">
              <Icon aria-hidden="true" className={cn("size-4 shrink-0", TONE_CLASS[a.tone])} strokeWidth={1.75} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 block text-small font-medium leading-4 text-fg">{t(a.label)}</span>
                {a.detail ? <span className="block truncate text-[11px] text-fg-3">{attentionDetail(a.detail, t)}</span> : null}
              </span>
              <span className={cn("rounded-full bg-surface-3 px-2 py-0.5 text-small font-semibold tabular", TONE_CLASS[a.tone])}>{a.count}</span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-fg-3 transition-transform group-hover:translate-x-0.5" strokeWidth={1.75} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The API's detail lines ("about 12 days left", "€40.00 available") in the interface language. */
function attentionDetail(detail: string, t: (s: string, v?: Record<string, string | number>) => string) {
  const days = /^about (\d+) days left$/.exec(detail);
  if (days) return t("about {n} days left", { n: days[1]! });
  const avail = /^(.+) available$/.exec(detail);
  if (avail) return t("{amount} available", { amount: avail[1]! });
  return t(detail);
}

// ---------------------------------------------------------------- countries

/** A ranked row: a country (flag from `iso2`) or anything else (`flag: null`, e.g. a network). */
export type CountryRow = { iso2: string; name: string; value: number; display: string; detail?: string; flag?: string | null };

/**
 * Ranked items with inline bars. On the dashboard: the top countries
 * (selecting one focuses the dashboard on it), or, with a country in focus,
 * the networks used there (selecting one narrows to that network).
 */
export function TopCountriesCard<M extends string>({
  title,
  selectLabel,
  metric,
  onMetric,
  metrics,
  rows,
  selected,
  onSelect,
  onOpen,
  loading,
  className,
}: {
  metric: M;
  onMetric: (m: M) => void;
  metrics: readonly (readonly [M, string])[];
  /** Sorted by the chosen metric. */
  rows: CountryRow[];
  selected: string | null;
  onSelect: (iso2: string | null) => void;
  /** Open Usage for a country. */
  onOpen: (iso2: string) => void;
  title?: string;
  selectLabel?: string;
  loading?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const top = rows.slice(0, 6);
  const max = Math.max(0, ...top.map((r) => r.value));
  const total = rows.reduce((a, r) => a + r.value, 0);
  return (
    <Panel title={title ?? t("Top countries")} className={className} action={metrics.length > 1 ? <Seg value={metric} onChange={onMetric} options={metrics} label={t("Rank countries by")} /> : undefined}>
      {loading ? (
        <Skeleton className="h-full" />
      ) : top.length === 0 ? (
        <p className="m-auto text-small text-fg-3">{t("No usage in this period")}</p>
      ) : (
        <ol className={cn("flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto", top.length >= 5 ? "justify-between" : "justify-start gap-2")}>
          {top.map((r) => {
            const on = selected === r.iso2;
            return (
              <li key={r.iso2} className={cn("group rounded-control px-1.5 py-1 transition-colors", on ? "bg-surface-3/70" : "hover:bg-surface-3/40")}>
                <div className="flex min-w-0 items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => onSelect(on ? null : r.iso2)}
                    aria-pressed={on}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left text-fg focus-visible:outline-2 focus-visible:outline-primary"
                    title={selectLabel ?? t("Focus the dashboard on this country")}
                  >
                    {r.flag === null ? null : <span aria-hidden="true">{r.flag ?? countryFlag(r.iso2)}</span>}
                    <span className="truncate">{r.name}</span>
                  </button>
                  <span className="shrink-0 font-medium tabular text-fg">{r.display}</span>
                  <span className="w-8 shrink-0 text-right text-[11px] text-fg-3 tabular">{total > 0 ? `${Math.round((r.value / total) * 100)}%` : ""}</span>
                  <button
                    type="button"
                    onClick={() => onOpen(r.iso2)}
                    aria-label={t("Open usage for {name}", { name: r.name })}
                    className="grid size-5 shrink-0 place-items-center rounded text-fg-3 opacity-60 transition-opacity hover:text-fg group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <ChevronRight className="size-3.5" strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
                <div className="ml-[22px] mr-[60px] mt-0.5 h-1 overflow-hidden rounded-full bg-surface-3/60" aria-hidden="true">
                  <div className="h-full rounded-full bg-[var(--series-1)]" style={{ width: `${max > 0 ? Math.max(2, (r.value / max) * 100) : 0}%` }} />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------- tables

export type Col<T> = { key: string; header: string; cell: (row: T) => ReactNode; align?: "left" | "right"; className?: string };

/** A compact table that scrolls inside its card, header pinned. */
export function MiniTable<T>({ rows, cols, rowKey, empty, caption }: { rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; empty: string; caption: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full table-fixed text-[12px] tabular">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-[1] bg-[var(--glass-strong)] backdrop-blur-sm">
          <tr className="text-[11px] text-fg-3">
            {cols.map((c) => (
              <th key={c.key} scope="col" className={cn("pb-1 font-medium", c.align === "left" ? "text-left" : "text-right", c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="border-t border-border/60">
              {cols.map((c, i) =>
                i === 0 ? (
                  <th key={c.key} scope="row" className={cn("truncate py-[5px] text-left font-normal text-fg", c.className)}>
                    {c.cell(r)}
                  </th>
                ) : (
                  <td key={c.key} className={cn("truncate py-[5px] text-fg-2", c.align === "left" ? "text-left" : "text-right", c.className)}>
                    {c.cell(r)}
                  </td>
                ),
              )}
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={cols.length} className="py-4 text-center text-fg-3">
                {empty}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function TrendText({ value }: { value: number | null }) {
  const { t } = useI18n();
  if (value === null) return <span className="text-fg-3">–</span>;
  const up = value >= 0;
  return (
    <span className={cn("inline-flex items-center justify-end gap-0.5", Math.abs(value) < 0.005 ? "text-fg-3" : up ? "text-accent" : "text-warning")}>
      {up ? <ArrowUpRight aria-hidden="true" className="size-3" strokeWidth={2} /> : <ArrowDownRight aria-hidden="true" className="size-3" strokeWidth={2} />}
      <span className="sr-only">{t(up ? "up" : "down")} </span>
      {num(Math.abs(value * 100))}%
    </span>
  );
}

/** One card with tabs (Needs attention | Plans | Resellers); a tab can carry a count badge. */
export function TabbedCard<K extends string>({
  tabs,
  value,
  onChange,
  children,
  action,
  className,
}: {
  tabs: readonly { key: K; label: string; badge?: number; tone?: "warning" | "info" }[];
  value: K;
  onChange: (k: K) => void;
  children: ReactNode;
  /** Right of the tabs (the open tab's switch or link). */
  action?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const { t: tr } = useI18n();
  return (
    <section className={cn("glass-card flex min-h-0 min-w-0 flex-col overflow-hidden p-3.5 pb-3", className)} aria-label={tabs.find((t) => t.key === value)?.label}>
      <div className="mb-2 flex items-end gap-3 border-b border-border">
        <div role="tablist" aria-label={tr("Details")} className="-mb-px flex min-w-0 flex-1 items-center gap-4 overflow-x-auto [scrollbar-width:none]">
          {tabs.map((t) => (
            <button
              key={t.key}
              id={`${id}-${t.key}`}
              type="button"
              role="tab"
              aria-selected={value === t.key}
              aria-controls={`${id}-panel`}
              onClick={() => onChange(t.key)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-1.5 text-body font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                value === t.key ? "border-primary text-fg" : "border-transparent text-fg-3 hover:text-fg-2",
              )}
            >
              {t.label}
              {t.badge ? <span className={cn("rounded-full px-1.5 text-[11px] leading-[17px] tabular", t.tone === "warning" ? "bg-warning/20 text-warning" : "bg-surface-3 text-fg-2")}>{t.badge}</span> : null}
            </button>
          ))}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2 pb-1.5">{action}</div> : null}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${value}`} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------- supply

export type SupplyLine = { label: string; value: string; note: string; level: RunwayLevel; href: string; title?: string };
const LEVEL_RANK: Record<RunwayLevel, number> = { ok: 0, warning: 1, critical: 2 };

/** One tile for what keeps sales running: the Yesim balance runway and the free eSIM stock (amber/red from Settings). */
export function SupplyTile({ lines, loading, className }: { lines: SupplyLine[]; loading?: boolean; className?: string }) {
  const { t } = useI18n();
  const worst = lines.reduce<RunwayLevel>((w, l) => (LEVEL_RANK[l.level] > LEVEL_RANK[w] ? l.level : w), "ok");
  return (
    <div
      className={cn(
        "glass-card flex min-w-0 flex-col justify-center gap-0.5 px-3 py-2",
        worst === "warning" && "bg-[color-mix(in_oklch,var(--warning)_7%,var(--glass))]",
        worst === "critical" && "bg-[color-mix(in_oklch,var(--danger)_9%,var(--glass))]",
        className,
      )}
    >
      <span className="text-small text-fg-2">{t("Supply")}</span>
      {loading ? (
        <Skeleton className="h-9 w-full" />
      ) : (
        lines.map((l) => (
          <Link
            key={l.label}
            href={l.href}
            title={l.title}
            className="-mx-1 flex min-w-0 items-baseline gap-1.5 rounded px-1 text-[12px] leading-[18px] transition-colors hover:bg-surface-3/40 focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span aria-hidden="true" className={cn("size-1.5 shrink-0 self-center rounded-full", LEVEL_DOT[l.level])} />
            <span className="min-w-0 flex-1 truncate text-fg-2">{l.label}</span>
            <span className="shrink-0 font-semibold tabular text-fg">{l.value}</span>
            <span className={cn("w-[52px] shrink-0 text-right text-[11px] tabular", LEVEL_TEXT[l.level])}>
              <span className="sr-only">{t(LEVEL_WORD[l.level])}</span>
              {l.note}
            </span>
          </Link>
        ))
      )}
    </div>
  );
}

// ----------------------------------------------------------------- networks

export type NetworkRankRow = { id: string; label: string; code: string; value: number; display: string; href: string };

/** Ranked networks: the top 8 with country codes, each opening Usage for that network, then "+N more networks". */
export function NetworksRankCard<M extends string>({
  metric,
  onMetric,
  metrics,
  rows,
  moreHref,
  loading,
  className,
}: {
  metric: M;
  onMetric: (m: M) => void;
  metrics: readonly (readonly [M, string])[];
  /** Sorted by the chosen metric. */
  rows: NetworkRankRow[];
  moreHref: string;
  loading?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const top = rows.slice(0, 8);
  const rest = rows.length - top.length;
  const max = Math.max(0, ...top.map((r) => r.value));
  const total = rows.reduce((a, r) => a + Math.max(0, r.value), 0);
  return (
    <Panel title={t("Networks")} className={className} action={<Seg value={metric} onChange={onMetric} options={metrics} label={t("Rank networks by")} />}>
      {loading ? (
        <Skeleton className="h-full" />
      ) : top.length === 0 ? (
        <p className="m-auto text-small text-fg-3">{t("No usage in this period")}</p>
      ) : (
        <>
          {/* two columns of four when the card is wide; one scrolling column when narrow */}
          <div className="@container flex min-h-0 flex-1 flex-col">
          <ol className="grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-x-5 gap-y-1 overflow-y-auto [scrollbar-width:thin] @md:auto-rows-auto @md:grid-flow-col @md:grid-cols-2 @md:grid-rows-4 @md:overflow-visible">
            {top.map((r, i) => (
              <li key={r.id} className="min-w-0">
                <Link href={r.href} className="group block rounded-control px-1 py-0.5 transition-colors hover:bg-surface-3/40 focus-visible:outline-2 focus-visible:outline-primary" title={t("Open usage on {name}", { name: r.label })}>
                  <span className="flex min-w-0 items-baseline gap-1.5 text-[12px]">
                    <span className="w-3 shrink-0 text-[11px] text-fg-3 tabular">{i + 1}</span>
                    <span className="min-w-0 truncate text-fg">{r.label}</span>
                    <span className="shrink-0 rounded bg-surface-3/70 px-1 text-[10px] font-medium text-fg-2">{r.code}</span>
                    <span className="ml-auto shrink-0 font-medium tabular text-fg">{r.display}</span>
                    <span className="w-8 shrink-0 text-right text-[11px] text-fg-3 tabular">{total > 0 ? `${Math.round((Math.max(0, r.value) / total) * 100)}%` : ""}</span>
                  </span>
                  <span className="ml-[18px] mt-0.5 block h-1 overflow-hidden rounded-full bg-surface-3/60" aria-hidden="true">
                    <span className="block h-full rounded-full bg-[var(--series-1)]" style={{ width: `${max > 0 ? Math.max(2, (Math.max(0, r.value) / max) * 100) : 0}%` }} />
                  </span>
                </Link>
              </li>
            ))}
          </ol>
          </div>
          {rest > 0 ? (
            <Link href={moreHref} className="mt-1 inline-flex items-center gap-1 self-start rounded text-small font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary">
              {t("+{n} more networks", { n: rest })}
              <ChevronRight aria-hidden="true" className="size-3.5" strokeWidth={2} />
            </Link>
          ) : null}
        </>
      )}
    </Panel>
  );
}
