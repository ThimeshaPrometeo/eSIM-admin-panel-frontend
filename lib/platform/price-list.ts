/**
 * Price list display helpers: filtering, grouping networks by country and the
 * ranges shown on a country row. Display only: every price, profit and margin
 * comes from the API; these only pick the lowest and highest of them.
 */
import { numberLocale } from "@/lib/i18n/store";
import { tr } from "@/lib/i18n/translate";
import { formatMoney, formatPerGb, formatPerMb } from "./money";
import type { PriceListRow } from "./types";

export type Range = { min: number; max: number };

export type CountryGroup = {
  iso2: string;
  country: string;
  rows: PriceListRow[];
  /** Networks with a price. */
  priced: number;
  lte: boolean;
  nr: boolean;
  volte: boolean;
  /** Per MB. */
  price: Range | null;
  cost: Range | null;
  profitPerGb: Range | null;
  margin: Range | null;
  markup: Range | null;
  discount: Range | null;
  up: number;
  down: number;
};

export type PriceFilters = { q: string; zone: string | null; tech: "5g" | "4g" | null };

export type SortKey = "country" | "cost" | "price" | "profit" | "margin";
export type Sort = { key: SortKey; desc: boolean };

export function rangeOf(values: (number | null | undefined)[]): Range | null {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
}

/** Up/down against the latest price update, or null when unchanged. */
export function changeDirection(r: Pick<PriceListRow, "change" | "pricePerMb">): "up" | "down" | null {
  if (!r.change || r.pricePerMb === null) return null;
  return r.pricePerMb > r.change.oldPricePerMb ? "up" : r.pricePerMb < r.change.oldPricePerMb ? "down" : null;
}

/**
 * Networks with a country that pass the filters. A search matching the
 * country keeps all its networks; one matching a network, MCC-MNC or TADIG
 * keeps those networks and opens the country (`open`).
 */
export function filterPriceRows(rows: PriceListRow[], f: PriceFilters): { rows: PriceListRow[]; open: Set<string> } {
  const term = f.q.trim().toLowerCase();
  const open = new Set<string>();
  const out = rows.filter((r) => {
    if (r.iso2 === "--") return false;
    if (f.zone && !r.zones.includes(f.zone)) return false;
    if (f.tech === "5g" && !r.nr) return false;
    if (f.tech === "4g" && !r.lte) return false;
    if (!term || r.country.toLowerCase().includes(term) || r.iso2.toLowerCase() === term) return true;
    const hit = r.operator.toLowerCase().includes(term) || r.mccMnc.includes(term) || r.tadigs.some((t) => t.toLowerCase().includes(term));
    if (hit) open.add(r.iso2);
    return hit;
  });
  return { rows: out, open };
}

const rowValue = (r: PriceListRow, key: SortKey): number | string | null =>
  key === "country" ? r.operator : key === "cost" ? (r.costPerMb ?? null) : key === "price" ? r.pricePerMb : key === "profit" ? (r.profitPerGb ?? null) : (r.marginPercent ?? null);

function compare(x: number | string | null, y: number | string | null, desc: boolean) {
  if (x === y) return 0;
  if (x === null) return 1; // unavailable last, either way
  if (y === null) return -1;
  const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en-GB");
  return desc ? -r : r;
}

/** One group per country, sorted; networks inside sorted the same way (by name for the country sort). */
export function groupByCountry(rows: PriceListRow[], sort: Sort = { key: "country", desc: false }): CountryGroup[] {
  const map = new Map<string, PriceListRow[]>();
  for (const r of rows) map.set(r.iso2, [...(map.get(r.iso2) ?? []), r]);
  const groups = [...map.values()].map((list): CountryGroup => {
    const priced = list.filter((r) => r.pricePerMb !== null);
    return {
      iso2: list[0]!.iso2,
      country: list[0]!.country,
      rows: [...list].sort((a, b) => compare(rowValue(a, sort.key), rowValue(b, sort.key), sort.key === "country" ? false : sort.desc) || a.operator.localeCompare(b.operator)),
      priced: priced.length,
      lte: list.some((r) => r.lte),
      nr: list.some((r) => r.nr),
      volte: list.some((r) => r.volte),
      price: rangeOf(priced.map((r) => r.pricePerMb)),
      cost: rangeOf(priced.map((r) => r.costPerMb)),
      profitPerGb: rangeOf(priced.map((r) => r.profitPerGb)),
      margin: rangeOf(priced.map((r) => r.marginPercent)),
      markup: rangeOf(priced.map((r) => r.markupPercent)),
      discount: rangeOf(priced.map((r) => r.discountPercent)),
      up: list.filter((r) => changeDirection(r) === "up").length,
      down: list.filter((r) => changeDirection(r) === "down").length,
    };
  });
  const groupValue = (g: CountryGroup): number | string | null =>
    sort.key === "country" ? g.country : sort.key === "cost" ? (g.cost?.min ?? null) : sort.key === "price" ? (g.price?.min ?? null) : sort.key === "profit" ? (g.profitPerGb?.min ?? null) : (g.margin?.min ?? null);
  return groups.sort((a, b) => compare(groupValue(a), groupValue(b), sort.desc) || a.country.localeCompare(b.country));
}

export type PriceListItem = { kind: "country"; group: CountryGroup; open: boolean } | { kind: "network"; group: CountryGroup; row: PriceListRow; last: boolean };

/** The rows on screen: each country, followed by its networks when open. */
export function flattenGroups(groups: CountryGroup[], open: (iso2: string) => boolean): PriceListItem[] {
  const out: PriceListItem[] = [];
  for (const g of groups) {
    const isOpen = open(g.iso2);
    out.push({ kind: "country", group: g, open: isOpen });
    if (isOpen) g.rows.forEach((row, i) => out.push({ kind: "network", group: g, row, last: i === g.rows.length - 1 }));
  }
  return out;
}

const same = (r: Range, eps: number) => r.max - r.min < eps;

/** "€1.23" or "€1.23–€4.56" per GB, from per-MB prices. */
export function formatGbRange(perMb: Range | null): string {
  if (!perMb) return tr("Unavailable");
  const a = formatPerGb(perMb.min);
  const b = formatPerGb(perMb.max);
  return a === b ? a : `${a}–${b}`;
}

/** The same range per MB (4 significant digits). */
export function formatMbRange(perMb: Range | null): string {
  if (!perMb) return tr("Unavailable");
  const a = formatPerMb(perMb.min);
  const b = formatPerMb(perMb.max);
  return tr("{price} per MB", { price: a === b ? a : `${a}–${b}` });
}

/** Euro amounts per GB already in GB (profit): "€0.52" or "€0.52–€3.10". */
export function formatEurRange(r: Range | null): string {
  if (!r) return "—";
  const f = (n: number) => `${n < 0 ? "−" : ""}${formatMoney(Math.abs(n))}`;
  return same(r, 0.005) ? f(r.min) : `${f(r.min)}–${f(r.max)}`;
}

export function formatPercent(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : `${n.toLocaleString(numberLocale(), { maximumFractionDigits: 1 })}%`;
}

export function formatPercentRange(r: Range | null): string {
  if (!r) return "—";
  return same(r, 0.05) ? formatPercent(r.min) : `${formatPercent(r.min)}–${formatPercent(r.max)}`;
}
