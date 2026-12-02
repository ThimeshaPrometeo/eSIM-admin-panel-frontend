/**
 * Display helpers for a wallet's prepaid credit (spec 2.1): the figures come
 * from the API (`CreditInfo`); nothing is recomputed here.
 */
import { tr } from "@/lib/i18n/translate";
import type { CreditStatus } from "./status";

/** "about 12 days left at current usage" (null = no usage in the last 7 days). */
export function daysLeftText(daysLeft: number | null, status?: CreditStatus): string {
  if (status === "stopped") return tr("Stopped: no credit");
  if (daysLeft === null) return tr("No usage in the last 7 days");
  if (daysLeft < 1) return tr("less than a day left at current usage");
  if (daysLeft > 365) return tr("over a year left at current usage");
  return tr(daysLeft === 1 ? "about {n} day left at current usage" : "about {n} days left at current usage", { n: daysLeft });
}

/** Short form for tables: "about 4 days". */
export function daysLeftShort(daysLeft: number | null, status?: CreditStatus): string {
  if (status === "stopped") return tr("Stopped");
  if (daysLeft === null) return "—";
  if (daysLeft < 1) return tr("under a day");
  if (daysLeft > 365) return tr("over a year");
  return tr(daysLeft === 1 ? "about {n} day" : "about {n} days", { n: daysLeft });
}

/** Text colour for a credit figure. */
export function creditTone(status: CreditStatus): string {
  return status === "ok" ? "" : status === "low" ? "text-warning" : "text-danger";
}
