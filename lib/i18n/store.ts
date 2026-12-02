/**
 * The interface language as plain state (no React), so formatters in
 * lib/platform (money, dates) can follow it too. React reads it through
 * `useI18n()` (lib/i18n/index.ts). Remembered on this device.
 */
export type Lang = "en" | "it";

export const LANGS: { code: Lang; label: string; short: string; locale: string }[] = [
  { code: "en", label: "English", short: "EN", locale: "en-GB" },
  { code: "it", label: "Italiano", short: "IT", locale: "it-IT" },
];

const KEY = "esim-lang";
const listeners = new Set<() => void>();
let current: Lang | null = null;

function read(): Lang {
  try {
    return localStorage.getItem(KEY) === "it" ? "it" : "en";
  } catch {
    return "en";
  }
}

export const localeOf = (lang: Lang) => LANGS.find((l) => l.code === lang)!.locale;

/** The language now: English on the server, else the saved choice. */
export const currentLang = (): Lang => (typeof window === "undefined" ? "en" : (current ??= read()));

/** The locale for formatting numbers and dates ("en-GB" / "it-IT"). */
export const numberLocale = () => localeOf(currentLang());

export function setLang(lang: Lang) {
  current = lang;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* private mode: applies for this visit */
  }
  document.documentElement.lang = localeOf(lang);
  listeners.forEach((l) => l());
}

export function subscribeLang(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
