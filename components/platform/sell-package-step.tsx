"use client";

import { useId, useMemo, useRef, useState } from "react";
import { HoverCard } from "radix-ui";
import { ArrowRight, Globe2, MapPin, Search, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePortalContainer } from "@/components/ui/portal-container";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { countryFlag } from "@/lib/platform/coverage";
import { formatMoney, formatPerGb } from "@/lib/platform/money";
import { DATA_FILTERS, DURATION_FILTERS, matchesFilters, SORTS, sortTemplates, TYPE_FILTERS, type SellFilters, type SellSort } from "@/lib/platform/sell-catalogue";
import type { CatalogueItem, PriceRange } from "@/lib/platform/types";
import { formatPlanData } from "@/lib/platform/units";
import { cn } from "@/lib/utils";
import { FilterSelect } from "./fields";
import { GlassCard } from "./glass-card";
import { useFit } from "./fit-page";
import { EmptyState } from "./primitives";
import { StatusChip } from "./status-chip";
import { tr, useI18n, type T } from "@/lib/i18n";
import type { Recurring } from "@/lib/platform/template-form";

/** recurringWords() in the interface language: "one package", "renews monthly × 7", "monthly until stopped". */
function recurringText(r: Recurring | null, t: T): string {
  if (!r) return t("one package");
  const unit = { daily: ["day", "days"], weekly: ["week", "weeks"], monthly: ["month", "months"] }[r.period];
  const how = r.every === 1 ? t(r.period) : t("every {n} {unit}", { n: r.every, unit: t(unit[1]!) });
  return r.renewals === null ? t("{how} until stopped", { how }) : t("renews {how} × {n}", { how, n: r.renewals });
}

export const CREDIT_TOOLTIP = "Nothing is set aside: usage is charged per MB from your credit as it's reported.";

export type Destination = { iso2: string; name: string };

const keyOf = (p: CatalogueItem) => `${p.planId}:${p.resellerPlanId ?? ""}`;

/** "€0.95–€1.80 per GB in Italy · typically €1.24" */
export function perGbRangeText(r: PriceRange, where: string | null) {
  const same = Math.abs(r.max - r.min) < 0.005;
  const span = same ? formatPerGb(r.min / 1024) : `${formatPerGb(r.min / 1024)}–${formatPerGb(r.max / 1024)}`;
  const head = where ? tr("{span} per GB in {where}", { span, where }) : tr("{span} per GB across the zone", { span });
  return same ? head : `${head} · ${tr("typically {price}", { price: formatPerGb(r.typical / 1024) })}`;
}

/**
 * Sell eSIM / Assign package, step 1: destination first, then a compact list
 * of templates that work there, priced for that country at the viewer's own
 * prices, with the expected cost (usage is charged per MB from the credit).
 */
export function PackageStep({
  destination,
  onDestination,
  selected,
  onSelect,
  onContinue,
  stopped,
  sponsor,
}: {
  destination: Destination | null;
  onDestination: (d: Destination | null) => void;
  selected: CatalogueItem | null;
  onSelect: (p: CatalogueItem) => void;
  onContinue: () => void;
  /** The credit is at or below the stop threshold: selling is blocked. */
  stopped: boolean;
  /** Assigning to an eSIM: only templates of its sponsor fit. */
  sponsor: string | null;
}) {
  const fit = useFit();
  const { t, country } = useI18n();
  const iso = destination?.iso2 ?? null;
  const all = useResource(() => catalogueApi.listPlansCatalogue({ country: iso }), [iso]);
  const countries = useResource(() => catalogueApi.listCoverageCountries({}), ["sell-countries"]);
  const names = useMemo(() => new Map((countries.data ?? []).map((c) => [c.iso2, country(c.iso2, c.name)])), [countries.data, country]);
  const [filters, setFilters] = useState<SellFilters>({});
  const [sort, setSort] = useState<SellSort>("value");
  const rows = useMemo(
    () => sortTemplates((all.data ?? []).filter((p) => (!sponsor || p.sponsor === sponsor) && matchesFilters(p, filters)), sort),
    [all.data, sponsor, filters, sort],
  );
  // the selection follows the list: re-read the chosen template's prices for the new destination
  const current = selected ? (all.data?.find((p) => keyOf(p) === keyOf(selected)) ?? selected) : null;
  const listRef = useRef<HTMLDivElement>(null);

  const move = (dir: 1 | -1) => {
    if (!rows.length) return;
    const i = current ? rows.findIndex((p) => keyOf(p) === keyOf(current)) : -1;
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + dir))]!;
    onSelect(next);
    listRef.current?.querySelector<HTMLElement>(`[data-key="${keyOf(next)}"]`)?.focus();
  };

  return (
    <div className={cn("flex flex-col gap-4", fit && "min-h-0 flex-1")} data-testid="package-step">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
        <DestinationSearch countries={(countries.data ?? []).filter((c) => c.planCount > 0).map((c) => ({ iso2: c.iso2, name: country(c.iso2, c.name) }))} value={destination} onChange={onDestination} />
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect label="Data" value={filters.data ?? null} onChange={(data) => setFilters((f) => ({ ...f, data }))} all="Any data" options={DATA_FILTERS} className="sm:w-36" />
          <FilterSelect label="Duration" value={filters.duration ?? null} onChange={(duration) => setFilters((f) => ({ ...f, duration }))} all="Any duration" options={DURATION_FILTERS} className="sm:w-40" />
          <FilterSelect label="Type" value={filters.type ?? null} onChange={(type) => setFilters((f) => ({ ...f, type }))} all="Any type" options={TYPE_FILTERS} className="sm:w-36" />
          <FilterSelect label="Sort" value={sort} onChange={(s) => setSort(s ?? "value")} options={SORTS} className="sm:w-40" />
        </div>
      </div>

      <div ref={listRef} className={cn("-m-1 p-1", fit && "min-h-0 flex-1 overflow-y-auto")} data-testid="template-list">
        {all.loading && !all.data ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-60 rounded-card" />
            ))}
          </div>
        ) : !rows.length ? (
          <div className="glass-card">
            <EmptyState
              illustration="globe"
              title={destination ? t("No templates for {country}", { country: country(destination.iso2, destination.name) }) : "No templates match"}
              description={Object.values(filters).some(Boolean) ? "Try fewer filters." : destination ? "No template's zone reaches this country. Try another destination." : "No template is available to sell right now."}
            />
          </div>
        ) : (
          <div
            role="radiogroup"
            aria-label={t("Package templates")}
            className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowRight") {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
                e.preventDefault();
                move(-1);
              }
            }}
          >
            {rows.map((p, i) => (
              <TemplateCard
                key={keyOf(p)}
                p={p}
                checked={!!current && keyOf(current) === keyOf(p)}
                focusable={current ? keyOf(current) === keyOf(p) : i === 0}
                destination={destination}
                names={names}
                onSelect={() => onSelect(p)}
                onChoose={() => {
                  onSelect(p);
                  // no credit: choosing only selects; the footer says why it can't go on
                  if (!stopped) onContinue();
                }}
              />
            ))}
          </div>
        )}
      </div>

      <SelectionFooter p={current} stopped={stopped} destination={destination} onContinue={onContinue} count={rows.length} />
    </div>
  );
}

function DestinationSearch({ countries, value, onChange }: { countries: { iso2: string; name: string }[]; value: Destination | null; onChange: (d: Destination | null) => void }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const { t, country } = useI18n();
  const ql = q.trim().toLowerCase();
  const matches = ql
    ? [
        ...countries.filter((c) => c.name.toLowerCase().startsWith(ql) || c.iso2.toLowerCase() === ql),
        ...countries.filter((c) => !c.name.toLowerCase().startsWith(ql) && c.iso2.toLowerCase() !== ql && c.name.toLowerCase().includes(ql)),
      ].slice(0, 8)
    : [];
  const pick = (c: { iso2: string; name: string }) => {
    onChange({ iso2: c.iso2, name: c.name });
    setQ("");
    setOpen(false);
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 xl:max-w-md">
      <label htmlFor={`${id}-q`} className="text-body font-medium">
        {t("Where is your customer travelling?")}
      </label>
      {value ? (
        <div className="flex h-12 items-center justify-between gap-2 rounded-control border border-primary/60 bg-surface-2/60 px-4" data-testid="destination">
          <span className="flex items-center gap-2 text-section font-semibold">
            <span aria-hidden="true">{countryFlag(value.iso2)}</span>
            {country(value.iso2, value.name)}
          </span>
          <Button variant="ghost" size="sm" onClick={() => onChange(null)} aria-label={t("Clear destination {country}", { country: country(value.iso2, value.name) })}>
            <X strokeWidth={1.5} />
            Change
          </Button>
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-fg-3" strokeWidth={1.5} />
          <Input
            id={`${id}-q`}
            role="combobox"
            aria-expanded={open && matches.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            autoComplete="off"
            value={q}
            placeholder="Search a country, e.g. Italy"
            className="h-12 pl-11 text-body"
            onChange={(e) => {
              setQ(e.target.value);
              setHi(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setHi((h) => Math.min(matches.length - 1, h + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHi((h) => Math.max(0, h - 1));
              } else if (e.key === "Enter" && matches[hi]) {
                e.preventDefault();
                pick(matches[hi]!);
              } else if (e.key === "Escape") setOpen(false);
            }}
          />
          {open && matches.length ? (
            <ul id={`${id}-list`} role="listbox" aria-label={t("Countries")} className="glass-pop absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-control p-1">
              {matches.map((c, i) => (
                <li
                  key={c.iso2}
                  role="option"
                  aria-selected={i === hi}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(c);
                  }}
                  onMouseEnter={() => setHi(i)}
                  className={cn("flex cursor-pointer items-center gap-2 rounded-[8px] px-3 py-2 text-body", i === hi && "bg-surface-3")}
                >
                  <span aria-hidden="true">{countryFlag(c.iso2)}</span>
                  {c.name}
                </li>
              ))}
            </ul>
          ) : open && ql ? (
            <p className="glass-pop absolute inset-x-0 top-full z-30 mt-1 rounded-control px-3 py-2 text-small text-fg-2">{t("No template works in a country called “{q}”.", { q })}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Coverage({ p, names }: { p: CatalogueItem; names: Map<string, string> }) {
  const container = usePortalContainer();
  const { t } = useI18n();
  if (p.countries.length === 1) {
    const iso = p.countries[0]!;
    return (
      <span className="flex items-center gap-1.5 truncate text-small">
        <span aria-hidden="true">{countryFlag(iso)}</span>
        {t("{country} only", { country: names.get(iso) ?? iso })}
      </span>
    );
  }
  const list = p.countries.map((c) => names.get(c) ?? c).sort((a, b) => a.localeCompare(b));
  return (
    <HoverCard.Root openDelay={200} closeDelay={100}>
      <HoverCard.Trigger asChild>
        <button type="button" onClick={(e) => e.stopPropagation()} className="flex items-center gap-1.5 text-small text-fg-2 underline decoration-dotted underline-offset-4 hover:text-fg" data-testid="coverage-count">
          <Globe2 className="size-4 shrink-0" strokeWidth={1.5} />
          {t("{n} countries", { n: p.countries.length })}
        </button>
      </HoverCard.Trigger>
      <HoverCard.Portal container={container}>
        <HoverCard.Content side="bottom" align="start" sideOffset={6} className="glass-pop z-50 w-80 rounded-[12px] p-3" data-testid="coverage-list">
          <p className="mb-2 text-small font-medium">
            {p.zoneName} · {t("{n} countries", { n: p.countries.length })}
          </p>
          <ul className="max-h-64 columns-2 gap-4 overflow-y-auto text-small text-fg-2">
            {list.map((n) => (
              <li key={n} className="truncate">
                {n}
              </li>
            ))}
          </ul>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

/** A template as a card (the approved card look): whole card selects, "Choose template" selects and goes on. */
function TemplateCard({
  p,
  checked,
  focusable,
  destination,
  names,
  onSelect,
  onChoose,
}: {
  p: CatalogueItem;
  checked: boolean;
  focusable: boolean;
  destination: Destination | null;
  names: Map<string, string>;
  onSelect: () => void;
  onChoose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { t, name, country } = useI18n();
  const where = destination ? country(destination.iso2, destination.name) : null;
  const flags = p.countries.slice(0, 8);
  return (
    <GlassCard
      interactive
      role="radio"
      aria-checked={checked}
      aria-label={name(p.name)}
      tabIndex={focusable ? 0 : -1}
      data-key={keyOf(p)}
      data-testid="template-card"
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === " ") {
          e.preventDefault();
          onSelect();
        } else if (e.key === "Enter") {
          e.preventDefault();
          onChoose();
        }
      }}
      className={cn("flex cursor-pointer flex-col gap-4 outline-none focus-visible:ring-2 focus-visible:ring-primary/60", checked && "ring-2 ring-primary")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {p.resellerPlanId ? (
            <p className="mb-1 inline-flex items-center gap-1 text-small font-medium text-accent">
              <Sparkles className="size-3.5" strokeWidth={1.5} />
              {t("Your template")}
            </p>
          ) : null}
          <h3 className="truncate text-section font-semibold">{name(p.name)}</h3>
          <p className="text-small text-fg-3">
            {p.resellerPlanId ? `${name(p.basePlanName)} · ` : ""}
            {p.zoneName} · {p.sponsor}
          </p>
          <p className="text-small text-fg-2" data-testid="template-terms">
            {recurringText(p.recurring, t)}
            {p.hotspot ? "" : ` · ${t("no hotspot")}`}
          </p>
        </div>
        <div className="text-right">
          <p className="text-section font-semibold tabular">{formatPlanData(p.dataBytes)}</p>
          <p className="text-small text-fg-3">{t("{n} days", { n: p.validityDays })}</p>
        </div>
      </div>

      <div>
        {p.countries.length === 1 ? (
          <Coverage p={p} names={names} />
        ) : (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen((o) => !o);
              }}
              className="flex items-center gap-2 text-small text-fg-2 hover:text-fg"
              aria-expanded={open}
              data-testid="coverage-count"
            >
              <span className="flex -space-x-1">
                {flags.map((c) => (
                  <span key={c} className="text-[15px]">
                    {countryFlag(c)}
                  </span>
                ))}
              </span>
              {t("Works in {n} countries", { n: p.countries.length })}
            </button>
            {open ? (
              <p className="mt-2 max-h-28 overflow-y-auto text-small leading-6 text-fg-2" data-testid="coverage-list">
                {p.countries
                  .map((c) => names.get(c) ?? c)
                  .sort((a, b) => a.localeCompare(b))
                  .join(", ")}
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5 rounded-control border border-border px-3 py-2.5 text-small">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-fg-3">{where ? t("Expected cost in {country}", { country: where }) : t("Expected cost")}</span>
          {p.expected ? (
            <Tooltip content={perGbRangeText(p.expected.perGb, where)}>
              <span className="cursor-help text-body font-semibold tabular" data-testid="expected-cost">
                ~{formatMoney(p.expected.cost)}
              </span>
            </Tooltip>
          ) : (
            <span className="text-fg-3">{t("No price")}</span>
          )}
        </div>
        <Tooltip content={t(CREDIT_TOOLTIP)}>
          <span className="w-fit cursor-help text-fg-3">{t("Charged per MB from your credit")}</span>
        </Tooltip>
        {p.sellingPrice ? <p className="text-fg-3">{t("You charge {amount}", { amount: formatMoney(p.sellingPrice) })}</p> : null}
      </div>

      <Button
        className="mt-auto"
        variant={checked ? "primary" : "secondary"}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          onChoose();
        }}
        arrow
      >
        Choose template
      </Button>
    </GlassCard>
  );
}

function SelectionFooter({ p, stopped, destination, onContinue, count }: { p: CatalogueItem | null; stopped: boolean; destination: Destination | null; onContinue: () => void; count: number }) {
  const { t, name, country } = useI18n();
  return (
    <div className="glass-card sticky bottom-0 z-10 flex flex-col gap-3 !rounded-control px-4 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="selection-footer">
      {p ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-body">
          <span className="font-semibold">{name(p.name)}</span>
          <span className="text-fg-2">
            {formatPlanData(p.dataBytes)} · {t("{n} days", { n: p.validityDays })} · {recurringText(p.recurring, t)}
          </span>
          {p.expected ? (
            <span className="flex items-center gap-1 text-fg-2">
              {destination ? <MapPin className="size-3.5" strokeWidth={1.5} /> : null}
              {t("Expected")} <span className="tabular text-fg">~{formatMoney(p.expected.cost)}</span>
              {destination ? ` ${t("in {country}", { country: country(destination.iso2, destination.name) })}` : ""}
            </span>
          ) : null}
          {stopped ? <StatusChip status={{ label: "Blocked: no credit", tone: "danger" }} className="h-5 text-[11px]" /> : null}
        </div>
      ) : (
        <p className="text-body text-fg-2">
          {t(count === 1 ? "Choose one of {n} template." : "Choose one of {n} templates.", { n: count })}
        </p>
      )}
      <Button disabled={!p || stopped} onClick={onContinue} className="shrink-0">
        Continue
        <ArrowRight strokeWidth={1.75} />
      </Button>
    </div>
  );
}
