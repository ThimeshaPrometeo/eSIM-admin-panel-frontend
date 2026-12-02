"use client";

import Link from "next/link";
import { Tooltip } from "@/components/ui/tooltip";
import { countryFlag } from "@/lib/platform/coverage";
import { formatTimes, type TopEsimStatus } from "@/lib/platform/top-esims";
import type { TopEsimBase } from "@/lib/platform/types";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { gb } from "./overview-view";

/** A row as the card shows it: the shared fields plus the viewer's money figure and its tooltip. */
export type TopEsimItem = TopEsimBase & {
  /** Admin/staff: reseller; resellers and assistants: null (never shown). */
  resellerName: string | null;
  /** Yesim cost (admin/staff) or spend (resellers); null when the viewer can't see money. */
  money: number | null;
  /** The money tooltip (admin/staff: revenue and profit; whether part is estimated). */
  moneyTip: string;
};

const STATUS: Record<TopEsimStatus, { label: string; dot: string }> = {
  active: { label: "Active", dot: "bg-accent" },
  blocked: { label: "Blocked", dot: "bg-danger" },
  // suspended: a ring, so it doesn't read as blocked by colour alone
  suspended: { label: "Suspended", dot: "border-[1.5px] border-danger bg-transparent" },
  stopped: { label: "Stopped: no credit", dot: "bg-danger" },
  inactive: { label: "No package running", dot: "bg-[var(--neutral)]" },
};

/**
 * The dashboard's Top eSIMs: rank, name (with ICCID, reseller and template
 * underneath), last network, data with a small bar, cost, a status dot and the
 * "Unusual" badge. The whole row opens the eSIM page; the list scrolls inside
 * the card (about six rows show at 1440×900).
 */
export function TopEsimsList({
  rows,
  metric,
  moneyLabel,
  formatMoney,
  unusualMultiple,
  canSeeSettings,
  empty,
}: {
  rows: TopEsimItem[];
  /** What the list is ranked by (that column is emphasised). */
  metric: "data" | "money";
  /** "Cost" or "Spend": the column header. */
  moneyLabel: string | null;
  formatMoney: (n: number) => string;
  unusualMultiple: number;
  /** Admins: the badge tooltip says where the threshold is set. */
  canSeeSettings: boolean;
  empty: string;
}) {
  const { t, name: tName, relative } = useI18n();
  if (!rows.length) return <p className="m-auto text-small text-fg-3">{empty}</p>;
  const maxBytes = Math.max(1, ...rows.map((r) => r.bytes));
  const now = new Date();
  const cols = moneyLabel ? "grid-cols-[14px_minmax(0,1fr)_minmax(0,112px)_72px_58px]" : "grid-cols-[14px_minmax(0,1fr)_minmax(0,128px)_80px]";
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="top-esims">
      <div aria-hidden="true" className={cn("grid shrink-0 items-end gap-x-2.5 whitespace-nowrap px-1 pb-0.5 text-[10px] font-medium uppercase leading-[14px] tracking-wide text-fg-3", cols)}>
        <span>#</span>
        <span>eSIM</span>
        <span>{t("Last network")}</span>
        <span className={cn("text-right", metric === "data" && "text-fg-2")}>{t("Data")}</span>
        {moneyLabel ? <span className={cn("text-right", metric === "money" && "text-fg-2")}>{moneyLabel}</span> : null}
      </div>
      <ol className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 [scrollbar-width:thin]" aria-label={t("Top eSIMs")}>
        {rows.map((r, i) => {
          const st = STATUS[r.status];
          const sub = [r.iccidLast4 ? `••• ${r.iccidLast4}` : null, r.resellerName ? t(r.resellerName) : null, tName(r.templateName)].filter(Boolean).join(" · ");
          const unusualTip = r.unusual
            ? `${t("{times}× the median of eSIMs on {template} in this period ({median}, {n} eSIMs).", { times: formatTimes(r.unusual.times), template: tName(r.unusual.templateName), median: gb(r.unusual.medianBytes), n: r.unusual.peers })} ${t(canSeeSettings ? "Unusual means more than {x}× (Settings)." : "Unusual means more than {x}×.", { x: formatTimes(unusualMultiple) })}`
            : null;
          return (
            <li key={r.esimId} data-testid="top-esim-row">
              <Link
                href={`/esim/esims/${r.esimId}`}
                className={cn("grid items-center gap-x-2.5 rounded-control px-1 py-px transition-colors hover:bg-surface-3/40 focus-visible:outline-2 focus-visible:outline-primary", cols)}
              >
                <span className="self-start pt-px text-[11px] text-fg-3 tabular">{i + 1}</span>
                <span className="min-w-0">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span aria-hidden="true" title={t(st.label)} className={cn("size-1.5 shrink-0 rounded-full", st.dot)} />
                    <span className="sr-only">{t(st.label)}: </span>
                    <span className="min-w-0 truncate text-[12.5px] font-medium leading-4 text-fg" data-testid="top-esim-name">
                      {r.name}
                    </span>
                    {r.unusual ? (
                      <Tooltip content={unusualTip}>
                        <span className="shrink-0 rounded-full bg-warning/15 px-1.5 text-[10px] font-semibold leading-4 text-warning" data-testid="unusual">
                          {t("Unusual")}
                          <span className="sr-only">: {unusualTip}</span>
                        </span>
                      </Tooltip>
                    ) : null}
                  </span>
                  <span className="block truncate pl-3 text-[11px] leading-[14px] text-fg-3" title={sub}>
                    {sub}
                  </span>
                </span>
                <span className="min-w-0 text-[11px] leading-[14px]">
                  {r.lastSeen ? (
                    <>
                      <span className="flex min-w-0 items-center gap-1 text-fg-2" title={`${r.lastSeen.operator}, ${r.lastSeen.country}`}>
                        <span aria-hidden="true">{countryFlag(r.lastSeen.iso2)}</span>
                        <span className="truncate">{r.lastSeen.operator}</span>
                      </span>
                      <span className="block truncate text-fg-3">{relative(r.lastSeen.at, now)}</span>
                    </>
                  ) : (
                    <span className="text-fg-3">{t("Not used yet")}</span>
                  )}
                </span>
                <span className="min-w-0 text-right">
                  <span className={cn("block text-[12px] leading-4 tabular", metric === "data" ? "font-medium text-fg" : "text-fg-2")}>{gb(r.bytes)}</span>
                  <span aria-hidden="true" className="ml-auto mt-[3px] block h-1 w-full overflow-hidden rounded-full bg-surface-3/60">
                    <span className="block h-full rounded-full bg-[var(--series-1)]" style={{ width: `${Math.max(3, (r.bytes / maxBytes) * 100)}%` }} />
                  </span>
                </span>
                {moneyLabel ? (
                  <span className="min-w-0 text-right">
                    {r.money !== null ? (
                      <Tooltip content={r.moneyTip}>
                        <span className={cn("block text-[12px] leading-4 tabular", metric === "money" ? "font-medium text-fg" : "text-fg-2")} data-testid="top-esim-money">
                          {formatMoney(r.money)}
                          <span className="sr-only"> ({r.moneyTip})</span>
                        </span>
                      </Tooltip>
                    ) : null}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
