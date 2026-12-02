/**
 * The Sell step's template list: plain-words description, filters and sort.
 * Display helpers only: prices come from the catalogue
 * (`CatalogueItem.expected`), never recomputed here.
 */
import type { Recurring } from "./template-form";
import type { CatalogueItem } from "./types";
import { BYTES } from "./units";

const ADVERB = { daily: "daily", weekly: "weekly", monthly: "monthly" } as const;
const UNIT = { daily: "day", weekly: "week", monthly: "month" } as const;

/** "one package", "renews monthly × 7", "monthly until stopped", "renews every 2 weeks × 4". */
export function recurringWords(r: Recurring | null): string {
  if (!r) return "one package";
  const how = r.every === 1 ? ADVERB[r.period] : `every ${r.every} ${UNIT[r.period]}s`;
  return r.renewals === null ? `${how} until stopped` : `renews ${how} × ${r.renewals}`;
}

export type DataFilter = "le5" | "5to20" | "ge20";
export type DurationFilter = "le15" | "16to31" | "gt31";
export type TypeFilter = "one_off" | "recurring";
export type SellSort = "value" | "data" | "validity";

export const DATA_FILTERS: { value: DataFilter; label: string }[] = [
  { value: "le5", label: "Up to 5 GB" },
  { value: "5to20", label: "5–20 GB" },
  { value: "ge20", label: "20 GB+" },
];
export const DURATION_FILTERS: { value: DurationFilter; label: string }[] = [
  { value: "le15", label: "Up to 15 days" },
  { value: "16to31", label: "16–31 days" },
  { value: "gt31", label: "Longer" },
];
export const TYPE_FILTERS: { value: TypeFilter; label: string }[] = [
  { value: "one_off", label: "One-off" },
  { value: "recurring", label: "Recurring" },
];
export const SORTS: { value: SellSort; label: string }[] = [
  { value: "value", label: "Best value" },
  { value: "data", label: "Most data" },
  { value: "validity", label: "Longest validity" },
];

export type SellFilters = { data?: DataFilter | null; duration?: DurationFilter | null; type?: TypeFilter | null };

type Item = Pick<CatalogueItem, "name" | "dataBytes" | "validityDays" | "recurring" | "expected">;

/** Up to 5 GB = ≤ 5 GB; 5–20 GB = more than 5 and less than 20; 20 GB+ = 20 GB or more. */
export function matchesFilters(p: Item, f: SellFilters): boolean {
  const gb = p.dataBytes / BYTES.GB;
  if (f.data === "le5" && !(gb <= 5)) return false;
  if (f.data === "5to20" && !(gb > 5 && gb < 20)) return false;
  if (f.data === "ge20" && !(gb >= 20)) return false;
  if (f.duration === "le15" && !(p.validityDays <= 15)) return false;
  if (f.duration === "16to31" && !(p.validityDays >= 16 && p.validityDays <= 31)) return false;
  if (f.duration === "gt31" && !(p.validityDays > 31)) return false;
  if (f.type === "one_off" && p.recurring) return false;
  if (f.type === "recurring" && !p.recurring) return false;
  return true;
}

/** Best value = lowest expected cost per GB (templates without a price last); then most data; longest validity. */
export function sortTemplates<P extends Item>(items: readonly P[], sort: SellSort): P[] {
  // expected cost per GB = data × typical price per GB ÷ data: the typical price per GB itself
  const perGb = (p: P) => p.expected?.perGb.typical ?? Number.POSITIVE_INFINITY;
  return [...items].sort((a, b) => {
    const d =
      sort === "value" ? perGb(a) - perGb(b) || a.dataBytes - b.dataBytes : sort === "data" ? b.dataBytes - a.dataBytes || perGb(a) - perGb(b) : b.validityDays - a.validityDays || perGb(a) - perGb(b);
    return d || a.name.localeCompare(b.name);
  });
}

