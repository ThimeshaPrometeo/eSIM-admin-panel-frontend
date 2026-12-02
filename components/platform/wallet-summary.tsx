"use client";

import { Info } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { useI18n } from "@/lib/i18n";
import { creditTone, daysLeftText } from "@/lib/platform/credit";
import { formatDate, formatDateTime } from "@/lib/platform/dates";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { CREDIT_STATUS } from "@/lib/platform/status";
import type { Wallet } from "@/lib/platform/types";
import { cn } from "@/lib/utils";
import { CountUp } from "./motion/count-up";
import { GlassCard } from "./glass-card";
import { StatusChip } from "./status-chip";

function Hint({ label, hint }: { label: string; hint: string }) {
  const { t } = useI18n();
  return (
    <span className="flex items-center gap-1.5 text-small text-fg-2">
      {t(label)}
      <Tooltip content={t(hint)}>
        <button className="text-fg-3 hover:text-fg" aria-label={t("About {name}", { name: t(label) })}>
          <Info className="size-3.5" strokeWidth={1.5} />
        </button>
      </Tooltip>
    </span>
  );
}

/**
 * A wallet's prepaid credit (spec 8.19): one main number, Credit, with "about
 * N days left at current usage"; then the last top-up, the outstanding amount
 * and the credit status with its thresholds.
 */
export function WalletSummary({ wallet, className }: { wallet: Wallet; className?: string }) {
  const { t } = useI18n();
  const outstanding = toNumber(wallet.outstanding);
  return (
    <GlassCard className={cn("grid grid-cols-2 gap-6 lg:grid-cols-[1.6fr_1fr_1fr_1fr]", className)} data-testid="wallet-summary">
      <div className="col-span-2 flex min-w-0 flex-col gap-1.5 lg:col-span-1">
        <Hint label="Credit" hint="What you've paid in, less the usage charged so far. Every eSIM uses data from it; when it reaches the stop threshold they all stop until a top-up." />
        <CountUp value={toNumber(wallet.credit)} format={(n) => formatMoney(n)} className={cn("whitespace-nowrap text-[30px] font-semibold leading-9 tracking-[-0.02em] tabular sm:text-display", creditTone(wallet.creditStatus))} />
        <span className={cn("text-small", wallet.creditStatus === "ok" ? "text-fg-2" : creditTone(wallet.creditStatus))} data-testid="days-left">
          {daysLeftText(wallet.daysLeft, wallet.creditStatus)}
          {wallet.daysLeft !== null && wallet.creditStatus !== "stopped" ? <span className="text-fg-3"> · {t("{amount} a day", { amount: formatMoney(wallet.avgDailySpend) })}</span> : null}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Hint label="Status" hint="Low and Critical are shares of the last top-up; Stopped is the stop threshold. Alerts go to you and the admins, in the app and by email." />
        <StatusChip status={CREDIT_STATUS[wallet.creditStatus]} className="w-fit" />
        <span className="text-small text-fg-3">
          {wallet.creditStatus === "stopped" && wallet.stoppedAt
            ? t("Stopped {when}", { when: formatDateTime(wallet.stoppedAt) })
            : t("Low {low} · Critical {critical}", { low: formatMoney(wallet.thresholds.low), critical: formatMoney(wallet.thresholds.critical) })}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Hint label="Last top-up" hint="The last credit added: a top-up, a deposit or an admin credit." />
        <span className="whitespace-nowrap text-[22px] font-semibold leading-8 tabular">{wallet.lastTopup ? formatMoney(wallet.lastTopup.amount) : "—"}</span>
        <span className="text-small text-fg-3">{wallet.lastTopup ? formatDate(wallet.lastTopup.at) : t("No top-up yet")}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Hint label="Outstanding" hint="Usage reported after the credit ran out (the supplier reports with a delay). The next top-up pays it first." />
        <span className={cn("whitespace-nowrap text-[22px] font-semibold leading-8 tabular", outstanding > 0 ? "text-danger" : undefined)}>{formatMoney(wallet.outstanding)}</span>
        <span className="text-small text-fg-3">{outstanding > 0 ? t("Taken first from the next top-up") : t("Nothing owed")}</span>
      </div>
    </GlassCard>
  );
}
