"use client";

import { Children, isValidElement, useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { formatRelative } from "@/lib/platform/dates";
import { translate, tr } from "./translate";
import { currentLang, localeOf, setLang, subscribeLang, type Lang } from "./store";

export { translate, tr };
export { LANGS, currentLang, localeOf, numberLocale, setLang, type Lang } from "./store";

/*
 * The interface language (English default, Italian). Remembered on this
 * device; every component using `useI18n` re-renders when it changes, and the
 * workspace remounts its page on a change (app-shell), so module formatters
 * (money, dates) follow too. The server and the first client render are
 * English, then the saved choice applies.
 */

const getServerSnapshot = (): Lang => "en";

// English country name → Italian, built once from the browser's names (every two-letter region code)
let countryWords: [RegExp, string][] | null = null;
function countryWordsIt(): [RegExp, string][] {
  if (countryWords) return countryWords;
  const pairs: [string, string][] = [];
  try {
    const en = new Intl.DisplayNames(["en"], { type: "region" });
    const it = new Intl.DisplayNames(["it"], { type: "region" });
    const A = 65;
    for (let i = 0; i < 26; i++)
      for (let j = 0; j < 26; j++) {
        const code = String.fromCharCode(A + i, A + j);
        const e = en.of(code);
        const x = it.of(code);
        if (e && x && e !== code && e !== x && !/Unknown/.test(e)) pairs.push([e, x]);
      }
  } catch {
    /* no Intl.DisplayNames: names stay as written */
  }
  // longest first, so "South Africa" wins over "Africa"
  pairs.sort((a, b) => b[0].length - a[0].length);
  countryWords = pairs.map(([e, x]) => [new RegExp(`\\b${e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), x]);
  return countryWords;
}

const WORDS_IT: [RegExp, string][] = [
  [/\bmonths\b/g, "mesi"],
  [/\bMonths\b/g, "Mesi"],
  [/\bmonth\b/g, "mese"],
  [/\bMonth\b/g, "Mese"],
  [/\bdays\b/g, "giorni"],
  [/\bDays\b/g, "Giorni"],
  [/\bweeks\b/g, "settimane"],
  [/\bWeeks\b/g, "Settimane"],
  [/\bpackage\b/g, "pacchetto"],
  [/\bplan\b/g, "piano"],
];

/**
 * A package template's name for display ("Italy 5 months" → "Italia 5 mesi"):
 * country names and duration words only; brand and product words stay.
 */
export function localizeName(lang: Lang, name: string): string {
  if (lang === "en") return name;
  let s = name;
  for (const [re, x] of countryWordsIt()) s = s.replace(re, x);
  for (const [re, x] of WORDS_IT) s = s.replace(re, x);
  return s;
}

export type T = (text: string, vars?: Record<string, string | number>) => string;

/** Translates the plain-text parts of `children` (leaf UI components: buttons, titles, labels). */
export function translateChildren(children: ReactNode, t: T): ReactNode {
  if (typeof children === "string") return t(children);
  if (Array.isArray(children)) return Children.map(children, (c) => (typeof c === "string" ? t(c) : c)) ?? children;
  return isValidElement(children) ? children : children;
}

export function useI18n() {
  const lang = useSyncExternalStore(subscribeLang, currentLang, getServerSnapshot);
  const t: T = useCallback((text, vars) => translate(lang, text, vars), [lang]);
  return useMemo(() => {
    const locale = localeOf(lang);
    const regions = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames([locale], { type: "region" }) : null;
    return {
      lang,
      locale,
      t,
      /** Translates a node when it is plain text; anything else as is. */
      tn: (node: ReactNode) => translateChildren(node, t),
      setLang,
      /** A country's name in the current language (falls back to `fallback`). */
      country: (iso2: string, fallback?: string) => (lang === "en" && fallback ? fallback : (safeRegion(regions, iso2) ?? fallback ?? iso2)),
      /** A package template's name in the interface language ("Italia 5 mesi"). */
      name: (n: string) => localizeName(lang, n),
      /** "5 min ago" / "5 min fa". */
      relative: (iso: string, now: Date) => (lang === "en" ? formatRelative(iso, now) : relativeIt(iso, now, locale)),
    };
  }, [lang, t]);
}

function safeRegion(regions: Intl.DisplayNames | null, iso2: string) {
  try {
    return regions?.of(iso2.toUpperCase());
  } catch {
    return undefined;
  }
}

function relativeIt(iso: string, now: Date, locale: string): string {
  const s = (now.getTime() - new Date(iso).getTime()) / 1000;
  const a = Math.abs(s);
  if (a < 60) return s < 0 ? "tra un momento" : "adesso";
  if (a >= 86400 * 14) return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
  const [v, unit] = a < 3600 ? [Math.round(a / 60), "min"] : a < 86400 ? [Math.round(a / 3600), "h"] : [Math.round(a / 86400), Math.round(a / 86400) === 1 ? "giorno" : "giorni"];
  return s < 0 ? `tra ${v} ${unit}` : `${v} ${unit} fa`;
}
