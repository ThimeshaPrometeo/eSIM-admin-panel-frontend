"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Calculator, ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { errorMessage } from "@/lib/api/errors";
import { countryFlag } from "@/lib/platform/coverage";
import { formatDate } from "@/lib/platform/dates";
import { formatPerGb, formatPerMb } from "@/lib/platform/money";
import {
  changeDirection,
  flattenGroups,
  formatEurRange,
  formatGbRange,
  formatMbRange,
  formatPercent,
  formatPercentRange,
  type CountryGroup,
  type PriceListItem,
  type Sort,
  type SortKey,
} from "@/lib/platform/price-list";
import type { PriceList, PriceListRow } from "@/lib/platform/types";
import { numberLocale, useI18n } from "@/lib/i18n";
import { tr } from "@/lib/i18n/translate";
import { cn } from "@/lib/utils";
import { useFit } from "./fit-page";
import { NetworkBadges } from "./network-badges";
import { EmptyState } from "./primitives";

const COUNTRY_H = 56;
const NETWORK_H = 46;
const HEADER_H = 44;
const OVERSCAN = 8;

type Col = { id: string; header: string; sort?: SortKey; align?: "right"; className?: string; country: (g: CountryGroup) => ReactNode; network: (r: PriceListRow) => ReactNode };

/**
 * The price list grouped by country (spec 8.13): one row per country with its
 * networks and price range, opening into its networks. Only the rows in view
 * are rendered (the list scrolls inside its card).
 */
export function PriceListTable({
  groups,
  list,
  chain,
  isOpen,
  onToggle,
  sort,
  onSort,
  onSimulate,
  loading,
  error,
  empty,
}: {
  groups: CountryGroup[] | undefined;
  list: PriceList | undefined;
  /** Admin/staff: supplier cost, markup, discount, profit and margin. */
  chain: boolean;
  isOpen: (iso2: string) => boolean;
  onToggle: (iso2: string) => void;
  sort: Sort;
  onSort: (s: Sort) => void;
  /** Admin/staff: opens the simulator for a country (networkId null) or a network. */
  onSimulate?: (iso2: string, networkId: string | null) => void;
  loading?: boolean;
  error?: unknown;
  empty: ReactNode;
}) {
  const fit = useFit();
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const items = useMemo(() => (groups ? flattenGroups(groups, isOpen) : []), [groups, isOpen]);
  const offsets = useMemo(() => {
    const o = [0];
    for (const it of items) o.push(o[o.length - 1]! + (it.kind === "country" ? COUNTRY_H : NETWORK_H));
    return o;
  }, [items]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [groups === undefined]); // eslint-disable-line react-hooks/exhaustive-deps -- re-attach once the list mounts

  // first and last rows in view (binary search on the row offsets)
  const top = Math.max(0, view.top - HEADER_H);
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1]! <= top) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.max(0, lo - OVERSCAN);
  let end = lo;
  while (end < items.length && offsets[end]! < top + view.height) end++;
  end = Math.min(items.length, end + OVERSCAN);
  const total = offsets[items.length] ?? 0;

  const latest = list?.latestUpdate ?? null;
  const cols = columns(chain, latest);
  const showSim = chain && !!onSimulate;
  const { t } = useI18n();

  return (
    <div className={cn("glass-card flex flex-col overflow-hidden", fit ? "min-h-0 flex-1" : "h-[70vh] min-h-[420px]")}>
      {error ? (
        <EmptyState illustration="signal" title="The price list didn't load" description={errorMessage(error)} />
      ) : !groups ? (
        <div className="flex flex-col gap-2 p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-11" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        empty
      ) : (
        <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto" data-testid="price-list-scroller">
          <table className="w-full border-separate border-spacing-0 text-body" aria-rowcount={items.length + 1}>
            <caption className="sr-only">{t("Price list by country")}</caption>
            <thead className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10">
              <tr>
                {cols.map((c, i) => {
                  const active = sort.key === c.sort;
                  return (
                    <th
                      key={c.id}
                      scope="col"
                      aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
                      className={cn(
                        "h-11 whitespace-nowrap border-b border-border-strong bg-surface-1 px-2.5 text-left align-middle text-small font-medium text-fg-2",
                        i === 0 && "pl-4",
                        c.align === "right" && "text-right",
                        c.className,
                      )}
                    >
                      {c.sort ? (
                        <button
                          className={cn("inline-flex items-center gap-1 rounded transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-primary", active && "text-fg", c.align === "right" && "flex-row-reverse")}
                          onClick={() => onSort(active ? { key: c.sort!, desc: !sort.desc } : { key: c.sort!, desc: false })}
                        >
                          {c.header}
                          {active ? sort.desc ? <ArrowDown className="size-3.5" strokeWidth={1.75} /> : <ArrowUp className="size-3.5" strokeWidth={1.75} /> : null}
                        </button>
                      ) : (
                        c.header
                      )}
                    </th>
                  );
                })}
                {showSim ? (
                  <th className="h-11 w-10 border-b border-border-strong bg-surface-1 pr-3">
                    <span className="sr-only">{t("Simulate")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className={cn(loading && "opacity-60 transition-opacity")}>
              {start > 0 ? <tr aria-hidden="true" style={{ height: offsets[start] }} /> : null}
              {items.slice(start, end).map((it, i) => (
                <ItemRow key={it.kind === "country" ? `c-${it.group.iso2}` : `n-${it.row.id}`} item={it} index={start + i} cols={cols} onToggle={onToggle} onSimulate={showSim ? onSimulate : undefined} />
              ))}
              {end < items.length ? <tr aria-hidden="true" style={{ height: total - offsets[end]! }} /> : null}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ItemRow({ item, index, cols, onToggle, onSimulate }: { item: PriceListItem; index: number; cols: Col[]; onToggle: (iso2: string) => void; onSimulate?: (iso2: string, networkId: string | null) => void }) {
  const { t, country } = useI18n();
  const cell = "whitespace-nowrap border-b border-border px-2.5 align-middle";
  if (item.kind === "country") {
    const g = item.group;
    return (
      <tr
        aria-rowindex={index + 2}
        aria-expanded={item.open}
        data-country={g.iso2}
        tabIndex={0}
        className={cn("group cursor-pointer outline-none transition-colors duration-[180ms] hover:[&>td]:bg-surface-3/55 focus-visible:[&>td]:bg-surface-3/55", item.open && "[&>td]:bg-surface-2/60")}
        style={{ height: COUNTRY_H }}
        onClick={() => onToggle(g.iso2)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onToggle(g.iso2);
          }
        }}
      >
        {cols.map((c, i) => (
          <td key={c.id} className={cn(cell, i === 0 && "pl-4", c.align === "right" && "text-right tabular", c.className)}>
            {c.country(g)}
          </td>
        ))}
        {onSimulate ? (
          <td className={cn(cell, "pr-3 text-right")}>
            <SimulateButton label={t("Simulate {name}", { name: country(g.iso2, g.country) })} disabled={g.priced === 0} onClick={() => onSimulate(g.iso2, null)} />
          </td>
        ) : null}
      </tr>
    );
  }
  const r = item.row;
  return (
    <tr aria-rowindex={index + 2} data-network={r.id} className="group transition-colors duration-[180ms] hover:[&>td]:bg-surface-3/55 [&>td]:bg-surface-2/30" style={{ height: NETWORK_H }}>
      {cols.map((c, i) => (
        <td key={c.id} className={cn(cell, i === 0 && "pl-4", c.align === "right" && "text-right tabular", c.className, item.last ? "border-border" : "border-border/50")}>
          {c.network(r)}
        </td>
      ))}
      {onSimulate ? (
        <td className={cn(cell, "pr-3 text-right", item.last ? "border-border" : "border-border/50")}>
          <SimulateButton label={t("Simulate {name}", { name: `${r.operator}, ${country(r.iso2, r.country)}` })} disabled={r.pricePerMb === null} onClick={() => onSimulate(r.iso2, r.id)} />
        </td>
      ) : null}
    </tr>
  );
}

function SimulateButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <Tooltip content={disabled ? "No price to simulate" : "Simulate"} side="left">
      <button
        type="button"
        aria-label={label}
        aria-disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) onClick();
        }}
        className={cn(
          "grid size-7 place-items-center rounded-full text-fg-3 transition-colors focus-visible:outline-2 focus-visible:outline-primary",
          disabled ? "cursor-not-allowed opacity-40" : "hover:bg-surface-3 hover:text-primary",
        )}
      >
        <Calculator className="size-4" strokeWidth={1.5} />
      </button>
    </Tooltip>
  );
}

/** A price with its per-MB value on hover. */
function Price({ perMb, strong, children }: { perMb: number | null | undefined; strong?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  if (perMb === null || perMb === undefined) return <span className="text-fg-3">{t("Unavailable")}</span>;
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      {children}
      <Tooltip content={t("{price} per MB", { price: formatPerMb(perMb) })}>
        <span tabIndex={0} className={cn("rounded outline-none focus-visible:outline-2 focus-visible:outline-primary", strong && "font-medium text-fg")}>
          {formatPerGb(perMb)}
        </span>
      </Tooltip>
    </span>
  );
}

function RangeText({ perMb, strong }: { perMb: { min: number; max: number } | null; strong?: boolean }) {
  const { t } = useI18n();
  if (!perMb) return <span className="text-fg-3">{t("Unavailable")}</span>;
  return (
    <Tooltip content={formatMbRange(perMb)}>
      <span tabIndex={0} className={cn("rounded outline-none focus-visible:outline-2 focus-visible:outline-primary", strong && "font-medium text-fg")}>
        {formatGbRange(perMb)}
      </span>
    </Tooltip>
  );
}

type Latest = PriceList["latestUpdate"];

/** Up/down arrow for a price changed in the latest update; old and new values on hover. */
function ChangeMarker({ dir, oldPerMb, newPerMb, latest, what }: { dir: "up" | "down"; oldPerMb: number; newPerMb: number; latest: Latest; what: string }) {
  const pct = ((newPerMb - oldPerMb) / oldPerMb) * 100;
  const Icon = dir === "up" ? ArrowUp : ArrowDown;
  const { t, locale } = useI18n();
  const head = t(`${what} ${dir} {pct}%`, { pct: Math.abs(pct).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
  return (
    <Tooltip
      content={
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">
            {head}
            {latest ? ` ${t("in version {n} ({date})", { n: latest.version, date: formatDate(latest.effectiveFrom) })}` : ""}
          </span>
          <span className="tabular text-fg-2">
            {t("{from} → {to} per GB", { from: formatPerGb(oldPerMb), to: formatPerGb(newPerMb) })}
          </span>
          <span className="tabular text-fg-3">
            {t("{from} → {to} per MB", { from: formatPerMb(oldPerMb), to: formatPerMb(newPerMb) })}
          </span>
        </span>
      }
    >
      <span tabIndex={0} aria-label={t(`${what} ${dir} from {from} to {to} per GB`, { from: formatPerGb(oldPerMb), to: formatPerGb(newPerMb) })} className={cn("inline-grid size-4 place-items-center rounded outline-none focus-visible:outline-2 focus-visible:outline-primary", dir === "up" ? "text-danger" : "text-accent")}>
        <Icon className="size-3.5" strokeWidth={2} />
      </span>
    </Tooltip>
  );
}

function CountryChanges({ g, latest }: { g: CountryGroup; latest: Latest }) {
  const { t } = useI18n();
  if (!g.up && !g.down) return null;
  const parts = [g.up && t("{n} up", { n: g.up }), g.down && t("{n} down", { n: g.down })].filter(Boolean).join(", ");
  return (
    <Tooltip
      content={
        latest
          ? t("{changes} in version {n}. Open the country to see which networks.", { changes: parts, n: latest.version })
          : t("{changes} in the latest update. Open the country to see which networks.", { changes: parts })
      }
    >
      <span tabIndex={0} className="inline-flex items-center gap-0.5 rounded outline-none focus-visible:outline-2 focus-visible:outline-primary">
        {g.up ? <ArrowUp className="size-3.5 text-danger" strokeWidth={2} aria-label={t("{n} up", { n: g.up })} /> : null}
        {g.down ? <ArrowDown className="size-3.5 text-accent" strokeWidth={2} aria-label={t("{n} down", { n: g.down })} /> : null}
      </span>
    </Tooltip>
  );
}

/** A country's name in the interface language (falls back to the list's name). */
const regionNames = new Map<string, Intl.DisplayNames>();
function countryName(iso2: string, fallback: string): string {
  const loc = numberLocale();
  if (loc.startsWith("en")) return fallback;
  try {
    let names = regionNames.get(loc);
    if (!names) regionNames.set(loc, (names = new Intl.DisplayNames([loc], { type: "region" })));
    return names.of(iso2) ?? fallback;
  } catch {
    return fallback;
  }
}

function columns(chain: boolean, latest: Latest): Col[] {
  const name: Col = {
    id: "name",
    header: tr("Country / network"),
    sort: "country",
    className: "min-w-56",
    country: (g) => (
      <span className="flex items-center gap-2.5">
        <ChevronRight className="size-4 shrink-0 text-fg-3 transition-transform duration-200 group-aria-expanded:rotate-90" strokeWidth={1.5} aria-hidden="true" />
        <span className="text-[16px] leading-none">{countryFlag(g.iso2)}</span>
        <span className="font-medium">{countryName(g.iso2, g.country)}</span>
        <span className="text-small text-fg-3">
          {tr(g.rows.length === 1 ? "{n} network" : "{n} networks", { n: g.rows.length })}
          {g.priced < g.rows.length ? ` · ${tr("{n} unavailable", { n: g.rows.length - g.priced })}` : ""}
        </span>
        <CountryChanges g={g} latest={latest} />
      </span>
    ),
    network: (r) => (
      <span className="flex items-baseline gap-2 pl-[3.25rem]">
        <span>{r.operator}</span>
        <span className="font-mono text-small text-fg-3">{r.mccMnc}</span>
        {r.sponsor ? (
          <span className={cn("rounded-full border px-1.5 text-[10px] font-medium leading-4", r.sponsor === "SP05" ? "border-border text-fg-3" : "border-[color-mix(in_oklab,var(--primary)_45%,transparent)] text-fg-2")} data-sponsor={r.sponsor}>
            {r.sponsor}
          </span>
        ) : null}
      </span>
    ),
  };
  const techCol: Col = {
    id: "tech",
    header: tr("Technology"),
    country: (g) => <NetworkBadges lte={g.lte} fiveG={g.nr} />,
    network: (r) => <NetworkBadges lte={r.lte} fiveG={r.nr} volte={r.volte} />,
  };
  const marker = (r: PriceListRow, what: "Price" | "Supplier price") => {
    const dir = changeDirection(r);
    if (!dir || !r.change) return null;
    const oldPerMb = what === "Price" ? r.change.oldPricePerMb : r.change.oldCostPerMb;
    const newPerMb = what === "Price" ? r.pricePerMb : r.costPerMb;
    if (oldPerMb === undefined || newPerMb === null || newPerMb === undefined) return null;
    return <ChangeMarker dir={dir} oldPerMb={oldPerMb} newPerMb={newPerMb} latest={latest} what={what} />;
  };
  const price: Col = {
    id: "price",
    header: tr("Price €/GB"),
    sort: "price",
    align: "right",
    country: (g) => <RangeText perMb={g.price} strong />,
    network: (r) => (
      <Price perMb={r.pricePerMb} strong>
        {marker(r, "Price")}
      </Price>
    ),
  };
  if (!chain) return [name, techCol, price];
  const dash = <span className="text-fg-3">—</span>;
  return [
    name,
    techCol,
    {
      id: "cost",
      header: tr("Supplier €/GB"),
      sort: "cost",
      align: "right",
      country: (g) => <RangeText perMb={g.cost} />,
      network: (r) => <Price perMb={r.costPerMb}>{marker(r, "Supplier price")}</Price>,
    },
    { id: "markup", header: tr("Markup"), align: "right", country: (g) => (g.markup ? formatPercentRange(g.markup) : dash), network: (r) => (r.pricePerMb === null ? dash : formatPercent(r.markupPercent)) },
    {
      id: "discount",
      header: tr("Discount"),
      align: "right",
      country: (g) => (g.discount && g.discount.max > 0 ? formatPercentRange(g.discount) : dash),
      network: (r) => (r.pricePerMb === null || !r.discountPercent ? dash : formatPercent(r.discountPercent)),
    },
    price,
    {
      id: "profit",
      header: tr("Profit €/GB"),
      sort: "profit",
      align: "right",
      country: (g) => (g.profitPerGb ? <span className="text-accent">{formatEurRange(g.profitPerGb)}</span> : dash),
      network: (r) => (r.profitPerGb === null || r.profitPerGb === undefined ? dash : <span className="text-accent">{formatEurRange({ min: r.profitPerGb, max: r.profitPerGb })}</span>),
    },
    { id: "margin", header: tr("Margin %"), sort: "margin", align: "right", country: (g) => (g.margin ? formatPercentRange(g.margin) : dash), network: (r) => (r.marginPercent === null || r.marginPercent === undefined ? dash : formatPercent(r.marginPercent)) },
  ];
}
