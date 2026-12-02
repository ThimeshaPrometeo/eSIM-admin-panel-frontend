"use client";

import Link from "next/link";
import { AlertTriangle, OctagonX } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { daysLeftText } from "@/lib/platform/credit";
import { formatMoney, toNumber } from "@/lib/platform/money";
import type { CreditStatus } from "@/lib/platform/status";
import type { Money } from "@/lib/platform/types";
import { cn } from "@/lib/utils";

/**
 * The credit banner (reseller dashboard, wallet, sell flow): shown when the
 * credit is Low, Critical or Stopped, with the way out ("Request top-up").
 * `house`: the house wallet (direct sales; an admin adds credit).
 */
export function CreditBanner({
  status,
  credit,
  daysLeft,
  outstanding,
  house = false,
  topupHref = "/esim/wallet?request=1",
  className,
}: {
  status: CreditStatus;
  credit: Money;
  daysLeft: number | null;
  outstanding?: Money;
  house?: boolean;
  topupHref?: string | null;
  className?: string;
}) {
  const { t } = useI18n();
  if (status === "ok") return null;
  const stopped = status === "stopped";
  const owed = toNumber(outstanding ?? "0");
  const Icon = stopped ? OctagonX : AlertTriangle;
  const tone = status === "low" ? "warning" : "danger";
  const title = stopped
    ? house
      ? t("House wallet out of credit: direct-sale eSIMs are stopped")
      : t("Your eSIMs are stopped: no credit")
    : status === "critical"
      ? t("Credit is critical")
      : t("Credit is low");
  const body = stopped
    ? house
      ? t("Direct sales are blocked until an admin adds credit. Everything resumes by itself once the credit is above the stop threshold.")
      : t("New sales and packages are blocked and renewals are paused. Top up: once approved, everything resumes by itself.")
    : t("{credit} left, {days}. When it runs out every eSIM stops.", { credit: formatMoney(credit), days: daysLeftText(daysLeft) });
  return (
    <div
      role={stopped ? "alert" : "status"}
      data-testid="credit-banner"
      data-status={status}
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-control border px-4 py-3",
        tone === "warning"
          ? "border-[color-mix(in_oklab,var(--warning)_45%,transparent)] bg-[color-mix(in_oklab,var(--warning)_8%,transparent)]"
          : "border-[color-mix(in_oklab,var(--danger)_45%,transparent)] bg-[color-mix(in_oklab,var(--danger)_8%,transparent)]",
        className,
      )}
    >
      <Icon className={cn("size-5 shrink-0", tone === "warning" ? "text-warning" : "text-danger")} strokeWidth={1.5} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium">{title}</p>
        <p className="text-small text-fg-2">
          {body}
          {owed > 0 ? ` ${t("{amount} of usage is outstanding and is taken first from the next top-up.", { amount: formatMoney(owed) })}` : ""}
        </p>
      </div>
      {topupHref ? (
        <Link href={topupHref} className="text-small font-medium text-primary underline-offset-4 hover:underline">
          {house ? t("Add credit") : t("Request top-up")}
        </Link>
      ) : null}
    </div>
  );
}
