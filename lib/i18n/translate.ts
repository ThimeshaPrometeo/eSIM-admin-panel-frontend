/** Translation without React (lib modules, formatters); components use `useI18n()`. */
import { IT } from "./messages";
import { currentLang, type Lang } from "./store";

/** Translates an English string (falls back to it) and fills `{name}` placeholders. */
export function translate(lang: Lang, text: string, vars?: Record<string, string | number>): string {
  const s = lang === "it" ? (IT[text] ?? text) : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** `t()` in the language now (toasts from plain modules, exports). */
export const tr = (text: string, vars?: Record<string, string | number>) => translate(currentLang(), text, vars);
