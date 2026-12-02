/**
 * UI translations. English is the source: every string is written in English
 * in the code and looked up here by its exact text, so a missing entry simply
 * shows English. `{name}` placeholders are filled by `t(text, { name })`.
 *
 * One file per area, so work on one section never touches another. The same
 * English key may appear in two files only with the same Italian (tested).
 */
import { COMMON_IT } from "./it-common";
import { CREDIT_IT } from "./it-credit";
import { DASHBOARD_IT } from "./it-dashboard";
import { ESIMS_IT } from "./it-esims";
import { NOTIFY_IT } from "./it-notify";
import { PRODUCTS_IT } from "./it-products";
import { RESELLERS_IT } from "./it-resellers";

export const SOURCES: Record<string, Record<string, string>> = {
  common: COMMON_IT,
  dashboard: DASHBOARD_IT,
  products: PRODUCTS_IT,
  resellers: RESELLERS_IT,
  esims: ESIMS_IT,
  credit: CREDIT_IT,
  notify: NOTIFY_IT,
};

export const IT: Record<string, string> = Object.assign({}, ...Object.values(SOURCES));
