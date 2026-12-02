"use client";

import type { Column } from "./data-table";
import { EsimNameCell, LastSeenText } from "./esim-name";
import { StatusChip } from "./status-chip";
import { UsageBar } from "./usage";
import { formatDate } from "@/lib/platform/dates";
import { currentPackage, esimDisplayName } from "@/lib/platform/esim-rules";
import { esimStatus, installStatus, PLAN_STATE } from "@/lib/platform/status";
import type { Esim } from "@/lib/platform/types";
import { isLive } from "@/lib/platform/plan-state";
import { formatBytes, formatPlanData } from "@/lib/platform/units";
import { currentLang, localizeName, tr, useI18n } from "@/lib/i18n";

/** "5 min ago" in the interface language. */
function Ago({ iso }: { iso: string | null }) {
  const { relative } = useI18n();
  return <span className="text-fg-2">{iso ? relative(iso, new Date()) : "—"}</span>;
}

/** eSIM list columns (spec 8.2); `reseller` only for admin/staff. */
export function esimColumns({ reseller }: { reseller: boolean }): Column<Esim>[] {
  return [
    {
      id: "esim",
      header: "eSIM",
      cell: (e) => <EsimNameCell e={e} href={`/esim/esims/${e.id}`} className="max-w-64" />,
      sortValue: (e) => esimDisplayName(e).toLowerCase(),
      hideable: false,
    },
    { id: "status", header: "Status", cell: (e) => <StatusChip status={esimStatus(e.status, e.suspendedBy)} />, sortValue: (e) => e.status },
    { id: "install", header: "Install", cell: (e) => <StatusChip status={installStatus(e.installStatus, e.installStatusRaw)} />, sortValue: (e) => e.installStatus, defaultHidden: true },
    {
      id: "plan",
      header: "Current package",
      cell: (e) => {
        const p = currentPackage(e.plans);
        if (!p) return <span className="text-fg-3">—</span>;
        const live = e.plans.filter((x) => isLive(x.state)).length;
        return (
          <span className="flex flex-col gap-1">
            <span className="text-body">
              {localizeName(currentLang(), p.name)}
              {live > 1 ? <span className="text-fg-3"> +{live - 1}</span> : null}
            </span>
            {p.state !== "active" ? <StatusChip status={PLAN_STATE[p.state]} className="h-5 self-start text-[11px]" /> : null}
          </span>
        );
      },
      sortValue: (e) => currentPackage(e.plans)?.name ?? "",
    },
    {
      id: "usage",
      header: "Data used",
      cell: (e) =>
        e.limitBytes ? (
          <span className="flex w-32 flex-col gap-1.5">
            <span className="text-small text-fg-2 tabular">
              {tr("{used} of {limit}", { used: formatBytes(e.usedBytes), limit: formatPlanData(e.limitBytes) })}
            </span>
            <UsageBar used={e.usedBytes} limit={e.limitBytes} />
          </span>
        ) : (
          <span className="text-fg-3">—</span>
        ),
      sortValue: (e) => (e.limitBytes ? e.usedBytes / e.limitBytes : -1),
    },
    { id: "expiry", header: "Expires", cell: (e) => formatDate(e.expiresAt), sortValue: (e) => e.expiresAt ?? "", defaultHidden: true },
    { id: "customer", header: "Customer", cell: (e) => e.customerName ?? <span className="text-fg-3">—</span>, sortValue: (e) => e.customerName ?? "", className: "whitespace-normal min-w-28", defaultHidden: true },
    ...(reseller ? [{ id: "reseller", header: "Reseller", cell: (e: Esim) => e.resellerName ?? <span className="text-fg-2">{tr("Direct")}</span>, sortValue: (e: Esim) => e.resellerName ?? "" }] : []),
    { id: "lastSeen", header: "Last seen", cell: (e) => <LastSeenText seen={e.lastSeen} className="text-small" />, sortValue: (e) => e.lastSeen?.at ?? "", defaultHidden: true, className: "max-w-56" },
    { id: "activity", header: "Last activity", cell: (e) => <Ago iso={e.lastActivityAt} />, sortValue: (e) => e.lastActivityAt ?? "", defaultHidden: true },
  ];
}
