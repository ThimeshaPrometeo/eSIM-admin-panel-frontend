"use client";

import { AlertTriangle } from "lucide-react";
import { StatusChip } from "@/components/platform/status-chip";
import { Tooltip } from "@/components/ui/tooltip";
import { formatPerGb } from "@/lib/platform/money";
import type { StatusInfo } from "@/lib/platform/status";
import { TEMPLATE_STATUS_LABEL, type TemplateStatus } from "@/lib/platform/template-form";
import type { PriceStats } from "@/lib/platform/zone-builder";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Small shared pieces of the Location zones pages. */

const TEMPLATE_TONE: Record<TemplateStatus, StatusInfo["tone"]> = { draft: "info", available: "positive", retired: "neutral" };

export function TemplateStatusChip({ status, className }: { status: TemplateStatus; className?: string }) {
  return <StatusChip status={{ label: TEMPLATE_STATUS_LABEL[status], tone: TEMPLATE_TONE[status] }} className={className} />;
}

export function ZoneUseChip({ inUse, className }: { inUse: boolean; className?: string }) {
  return <StatusChip status={inUse ? { label: "In use", tone: "positive" } : { label: "Unused", tone: "neutral" }} className={className} />;
}

/** A plain chip for header facts ("SP05", "159 countries"). */
export function FactChip({ children, tone, className }: { children: React.ReactNode; tone?: "warning"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center whitespace-nowrap rounded-full border px-2.5 text-small text-fg-2",
        tone === "warning" ? "border-[color-mix(in_oklab,var(--warning)_40%,transparent)] text-fg" : "border-border",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** €/GB as "€0.44–€2.65 · median €0.73" (stats are already per GB). */
export function PerGbRange({ stats, spreadThreshold, className }: { stats: PriceStats | null; spreadThreshold?: number; className?: string }) {
  const { t } = useI18n();
  if (!stats) return <span className={cn("text-fg-3", className)}>{t("No price")}</span>;
  const same = Math.abs(stats.max - stats.min) < 0.005;
  const wide = spreadThreshold !== undefined && stats.spread > spreadThreshold;
  return (
    <span className={cn("inline-flex flex-col items-end leading-tight tabular", className)}>
      <span className="inline-flex items-center gap-1">
        {same ? formatPerGb(stats.min / 1024) : `${formatPerGb(stats.min / 1024)}–${formatPerGb(stats.max / 1024)}`}
        {wide ? (
          <Tooltip content={t("The most expensive network costs {n} times the cheapest: the same data costs that much more there, so credit runs out faster on it.", { n: stats.spread.toFixed(0) })}>
            <button type="button" aria-label={t("Large price spread: {n} times", { n: stats.spread.toFixed(0) })} className="text-warning">
              <AlertTriangle className="size-3.5" strokeWidth={1.75} />
            </button>
          </Tooltip>
        ) : null}
      </span>
      {same ? null : <span className="text-small text-fg-3">{t("median {price}", { price: formatPerGb(stats.median / 1024) })}</span>}
    </span>
  );
}
