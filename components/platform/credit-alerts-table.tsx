"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "./confirm-dialog";
import { DataTable, type Column } from "./data-table";
import { FilterSelect, SearchInput } from "./fields";
import { StatusChip } from "./status-chip";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { walletsApi } from "@/lib/api/wallets";
import { useI18n } from "@/lib/i18n";
import { creditTone, daysLeftShort } from "@/lib/platform/credit";
import { formatDate, formatDateTime, formatRelative } from "@/lib/platform/dates";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { CREDIT_STATUS, type CreditStatus } from "@/lib/platform/status";
import type { CreditAlertRow } from "@/lib/platform/types";

/**
 * Reseller management › Credit alerts: every reseller's credit, last top-up,
 * "about N days left", status (OK / Low / Critical / Stopped), and their
 * pending top-up request to approve. Thresholds are in Settings.
 */
export function CreditAlertsTable({ status, onStatus }: { status: CreditStatus | null; onStatus: (s: CreditStatus | null) => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const { can } = usePermission();
  const [q, setQ] = useState("");
  const { data, loading, error } = useResource(() => walletsApi.listCreditAlerts({ status, q }), ["credit-alerts", status, q]);
  const [approving, setApproving] = useState<CreditAlertRow | null>(null);
  const { run } = useAction();
  const canApprove = can("topup_requests", "manage");

  const columns: Column<CreditAlertRow>[] = [
    {
      id: "name",
      header: "Reseller",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium">{r.name}</span>
          {r.resellerStatus === "suspended" ? <span className="text-small text-fg-3">{t("Suspended")}</span> : null}
        </span>
      ),
      sortValue: (r) => r.name,
      hideable: false,
    },
    { id: "status", header: "Status", cell: (r) => <StatusChip status={CREDIT_STATUS[r.creditStatus]} />, sortValue: (r) => ["stopped", "critical", "low", "ok"].indexOf(r.creditStatus) },
    {
      id: "credit",
      header: "Credit",
      align: "right",
      cell: (r) => (
        <span className="flex flex-col items-end">
          <span className={`font-medium tabular ${creditTone(r.creditStatus)}`}>{formatMoney(r.credit)}</span>
          {toNumber(r.outstanding) > 0 ? <span className="text-small text-danger">{t("{amount} outstanding", { amount: formatMoney(r.outstanding) })}</span> : null}
        </span>
      ),
      sortValue: (r) => toNumber(r.credit),
    },
    {
      id: "days",
      header: "Days left",
      align: "right",
      cell: (r) => (
        <span className="flex flex-col items-end">
          <span className={r.creditStatus === "ok" ? "text-fg-2" : creditTone(r.creditStatus)}>{daysLeftShort(r.daysLeft, r.creditStatus)}</span>
          {r.creditStatus === "stopped" && r.stoppedAt ? <span className="text-small text-fg-3" title={formatDateTime(r.stoppedAt)}>{t("since {when}", { when: formatRelative(r.stoppedAt) })}</span> : <span className="text-small text-fg-3">{t("{amount} a day", { amount: formatMoney(r.avgDailySpend) })}</span>}
        </span>
      ),
      sortValue: (r) => (r.creditStatus === "stopped" ? -1 : (r.daysLeft ?? 1e9)),
    },
    {
      id: "last",
      header: "Last top-up",
      align: "right",
      cell: (r) =>
        r.lastTopup ? (
          <span className="flex flex-col items-end">
            <span className="tabular">{formatMoney(r.lastTopup.amount)}</span>
            <span className="text-small text-fg-3">{formatDate(r.lastTopup.at)}</span>
          </span>
        ) : (
          <span className="text-fg-3">—</span>
        ),
      sortValue: (r) => r.lastTopup?.at ?? "",
    },
    { id: "esims", header: "Running eSIMs", align: "right", cell: (r) => r.liveEsims, sortValue: (r) => r.liveEsims, defaultHidden: true },
    {
      id: "pending",
      header: "Pending top-up",
      align: "right",
      hideable: false,
      cell: (r) =>
        r.pendingTopup ? (
          canApprove ? (
            <Button
              size="sm"
              variant={r.creditStatus === "ok" ? "secondary" : "primary"}
              onClick={(e) => {
                e.stopPropagation();
                setApproving(r);
              }}
            >
              {t("Approve {amount}", { amount: formatMoney(r.pendingTopup.amount) })}
            </Button>
          ) : (
            <Link href="/esim/topup-requests" className="text-small text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
              {formatMoney(r.pendingTopup.amount)}
            </Link>
          )
        ) : (
          <span className="text-fg-3">—</span>
        ),
      sortValue: (r) => (r.pendingTopup ? 0 : 1),
    },
  ];

  return (
    <>
      <DataTable
        rows={data}
        loading={loading}
        error={error}
        columns={columns}
        rowKey={(r) => r.resellerId}
        onRowClick={(r) => router.push(`/esim/wallets/${r.walletId}`)}
        caption="Credit alerts"
        toolbar={
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Search reseller" />
            <FilterSelect
              label="Credit status"
              value={status}
              onChange={onStatus}
              all="All statuses"
              options={(["stopped", "critical", "low", "ok"] as const).map((s) => ({ value: s, label: CREDIT_STATUS[s].label }))}
            />
          </>
        }
        empty={{ title: "No resellers match", description: "Try another search or status.", illustration: "signal" }}
      />
      <ConfirmDialog
        open={!!approving}
        onOpenChange={(o) => !o && setApproving(null)}
        title={t("Approve {amount} for {name}?", { amount: formatMoney(approving?.pendingTopup?.amount ?? 0), name: approving?.name ?? "" })}
        description={
          approving ? (
            <span className="flex flex-col gap-1">
              <span>{t("Only approve once the transfer is in the bank account. A receipt is issued.")}</span>
              {toNumber(approving.outstanding) > 0 ? <span>{t("{amount} outstanding is paid first.", { amount: formatMoney(approving.outstanding) })}</span> : null}
              {approving.creditStatus === "stopped" ? <span>{t("If the credit ends above the stop threshold, their eSIMs resume at once and paused renewals proceed.")}</span> : null}
            </span>
          ) : null
        }
        confirmLabel="Approve top-up"
        onConfirm={async () => {
          await run(() => walletsApi.approveTopupRequest(approving!.pendingTopup!.id), {
            success: "Top-up approved",
            description: (x) => (x.effect?.resumed ? t("Their eSIMs resumed.") : undefined),
          });
          setApproving(null);
        }}
      />
    </>
  );
}
