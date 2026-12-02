"use client";

import { FitPage } from "@/components/platform/fit-page";
import { useRouter } from "next/navigation";
import { DataTable, type Column } from "@/components/platform/data-table";
import { PageHeader } from "@/components/platform/primitives";
import { StatusChip } from "@/components/platform/status-chip";
import { useResource } from "@/hooks/use-resource";
import { walletsApi } from "@/lib/api/wallets";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { RESELLER_STATUS } from "@/lib/platform/status-labels";
import { CREDIT_STATUS } from "@/lib/platform/status";
import { creditTone, daysLeftShort } from "@/lib/platform/credit";
import type { Wallet } from "@/lib/platform/types";

/** Wallets (spec 8.18): every wallet including the house wallet. */
export function WalletsClient() {
  const router = useRouter();
  const { data, loading, error } = useResource(() => walletsApi.listWallets(), ["wallets"]);
  const columns: Column<Wallet>[] = [
    {
      id: "name",
      header: "Wallet",
      cell: (w) => (
        <span className="flex items-center gap-2">
          <span className="font-medium">{w.name}</span>
          {w.kind === "house" ? <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-fg-2">Direct sales</span> : null}
        </span>
      ),
      sortValue: (w) => (w.kind === "house" ? "" : w.name),
      hideable: false,
    },
    { id: "status", header: "Status", cell: (w) => (w.kind === "house" ? <span className="text-fg-3">—</span> : <StatusChip status={RESELLER_STATUS[w.status]} />) },
    { id: "credit", header: "Credit", align: "right", cell: (w) => <span className={`font-medium ${creditTone(w.creditStatus)}`}>{formatMoney(w.credit)}</span>, sortValue: (w) => toNumber(w.credit) },
    { id: "days", header: "Days left", align: "right", cell: (w) => <span className="text-fg-2">{daysLeftShort(w.daysLeft, w.creditStatus)}</span>, sortValue: (w) => w.daysLeft ?? 1e9 },
    { id: "creditStatus", header: "Credit status", cell: (w) => <StatusChip status={CREDIT_STATUS[w.creditStatus]} />, sortValue: (w) => w.creditStatus },
    { id: "outstanding", header: "Outstanding", align: "right", cell: (w) => (toNumber(w.outstanding) > 0 ? <span className="font-medium text-danger">{formatMoney(w.outstanding)}</span> : <span className="text-fg-3">—</span>), sortValue: (w) => toNumber(w.outstanding) },
  ];
  return (
    <FitPage>
      <PageHeader title="Wallets" description="Every reseller's prepaid credit and the house wallet for direct sales. At the stop threshold a wallet's eSIMs stop until it's topped up." />
      <DataTable rows={data} loading={loading} error={error} columns={columns} rowKey={(w) => w.id} onRowClick={(w) => router.push(`/esim/wallets/${w.id}`)} defaultSort={{ id: "name" }} caption="Wallets" />
    </FitPage>
  );
}
