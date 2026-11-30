/**
 * Supplier price list import (demo store): reads the CSV exported from the
 * supplier portal (same columns as docs/reference/PriceList.csv), compares it
 * with the current catalogue and applies the price changes as a new price
 * version. Networks are matched on country, operator and MCC-MNC, the same
 * key scripts/build-networks.ts uses; duplicate rows are merged.
 */
import { ApiError } from "@/lib/api/errors";
import { isPriced } from "@/lib/platform/coverage";
import type { ImportedNetwork, PriceListImportPreview } from "@/lib/platform/types";
import { applyCostOverrides, CATALOGUE } from "./catalogue";
import type { DState } from "./model";

const REQUIRED = ["Country", "ISO2", "Operator", "MCC-MNC", "Data, €/MB"] as const;

function cells(line: string): string[] {
  return [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => (m[2] ?? m[1] ?? "").trim()).slice(0, -1);
}

const keyOf = (iso2: string, operator: string, mccMnc: string) => `${iso2}|${operator}|${mccMnc}`;

/** The networks in a supplier price list CSV. Throws PRICE_LIST_FILE_INVALID when a column is missing or nothing parses. */
export function parsePriceListCsv(text: string): ImportedNetwork[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = cells(lines[0] ?? "");
  const col = Object.fromEntries(REQUIRED.map((h) => [h, head.indexOf(h)])) as Record<(typeof REQUIRED)[number], number>;
  const missing = REQUIRED.filter((h) => col[h] < 0);
  if (missing.length) throw new ApiError(400, "PRICE_LIST_FILE_INVALID", `This file isn't a supplier price list: the column${missing.length > 1 ? "s" : ""} ${missing.map((m) => `“${m}”`).join(", ")} ${missing.length > 1 ? "are" : "is"} missing.`);
  const seen = new Map<string, ImportedNetwork>();
  for (const line of lines.slice(1)) {
    const c = cells(line);
    const rawIso = (c[col.ISO2] ?? "").toUpperCase();
    const iso2 = /^[A-Z]{2}$/.test(rawIso) ? rawIso : "--";
    const operator = (c[col.Operator] ?? "").replace(/\s+/g, " ").trim();
    const mccMnc = c[col["MCC-MNC"]] ?? "";
    if (!operator) continue;
    const key = keyOf(iso2, operator, mccMnc);
    if (seen.has(key)) continue;
    const raw = c[col["Data, €/MB"]] ?? "";
    const price = Number(raw);
    seen.set(key, { iso2, country: c[col.Country] ?? iso2, operator, mccMnc, costPerMb: raw !== "" && Number.isFinite(price) && price > 0 ? price : null });
  }
  if (!seen.size) throw new ApiError(400, "PRICE_LIST_FILE_INVALID", "This file has no networks in it.");
  return [...seen.values()];
}

/** Compares a file's networks with the catalogue's current supplier prices. */
export function diffPriceList(file: ImportedNetwork[], fileName: string, token: string): PriceListImportPreview {
  const byKey = new Map(CATALOGUE.networks.map((n) => [keyOf(n.iso2, n.operator, n.mccMnc), n]));
  const inFile = new Set<string>();
  const preview: PriceListImportPreview = { token, fileName, networks: file.length, added: [], removed: [], up: [], down: [], nowPriced: [], nowUnpriced: [], unchanged: 0 };
  for (const f of file) {
    const key = keyOf(f.iso2, f.operator, f.mccMnc);
    inFile.add(key);
    const n = byKey.get(key);
    if (!n) preview.added.push(f);
    else if (!isPriced(n) && f.costPerMb !== null) preview.nowPriced.push(f);
    else if (isPriced(n) && f.costPerMb === null) preview.nowUnpriced.push(f);
    else if (f.costPerMb === null || Math.abs(f.costPerMb - n.costPerMb!) < 1e-9) preview.unchanged += 1;
    else {
      const line = { ...f, networkId: n.id, oldCostPerMb: n.costPerMb!, deltaPercent: ((f.costPerMb - n.costPerMb!) / n.costPerMb!) * 100 };
      (f.costPerMb > n.costPerMb! ? preview.up : preview.down).push(line);
    }
  }
  for (const n of CATALOGUE.networks)
    if (!inFile.has(keyOf(n.iso2, n.operator, n.mccMnc))) preview.removed.push({ iso2: n.iso2, country: n.country, operator: n.operator, mccMnc: n.mccMnc, costPerMb: n.costPerMb });
  const order = (a: ImportedNetwork, b: ImportedNetwork) => a.country.localeCompare(b.country) || a.operator.localeCompare(b.operator);
  preview.added.sort(order);
  preview.removed.sort(order);
  preview.up.sort((a, b) => b.deltaPercent - a.deltaPercent);
  preview.down.sort((a, b) => a.deltaPercent - b.deltaPercent);
  return preview;
}

/**
 * Applies the price rises and falls as a new price version effective today.
 * The demo's network list is fixed, so networks added, removed, newly priced
 * or made unavailable are counted as skipped (the backend applies them).
 */
export function applyPriceChanges(s: DState, p: PriceListImportPreview, today: string, at: string): { version: number | null; applied: number; skipped: number } {
  const changes = [...p.up, ...p.down].map((c) => ({ networkId: c.networkId, oldCost: c.oldCostPerMb, newCost: c.costPerMb! }));
  const skipped = p.added.length + p.removed.length + p.nowPriced.length + p.nowUnpriced.length;
  if (!changes.length) return { version: null, applied: 0, skipped };
  const version = s.priceVersions[s.priceVersions.length - 1]!.version + 1;
  s.priceVersions.push({ version, effectiveFrom: today, syncedAt: at, changes });
  for (const c of changes) s.costOverrides[c.networkId] = c.newCost;
  applyCostOverrides(s.costOverrides);
  return { version, applied: changes.length, skipped };
}

