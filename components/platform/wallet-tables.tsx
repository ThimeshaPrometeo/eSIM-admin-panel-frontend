"use client";

import Link from "next/link";
import { type Column } from "./data-table";
import { EstimatedChip } from "./status-chip";
import { tr } from "@/lib/i18n";
import { formatDateTime } from "@/lib/platform/dates";
import { formatMoney, formatSignedMoney, toNumber } from "@/lib/platform/money";
import type { LedgerEntry, LedgerType } from "@/lib/platform/types";
import { cn } from "@/lib/utils";

export const LEDGER_TYPE: Record<LedgerType, string> = {
  topup: "Top-up",
  usage_charge: "Usage charge",
  usage_reprice: "Usage repriced",
  usage_outstanding: "Usage after stop (outstanding)",
  adjustment: "Adjustment",
  outstanding_recovery: "Outstanding payment",
  deposit: "Deposit",
};

/** Ledger rows (spec 8.18, 8.20): type, eSIM (usage is per eSIM per day), amount, credit after, reference, estimated/final for usage. */
export function ledgerColumns({ wallet, onExplain }: { wallet: boolean; onExplain?: (l: LedgerEntry) => void }): Column<LedgerEntry>[] {
  return [
    { id: "date", header: "Date", cell: (l) => <span className="text-fg-2">{formatDateTime(l.createdAt)}</span>, sortValue: (l) => l.createdAt, hideable: false },
    ...(wallet ? [{ id: "wallet", header: "Wallet", cell: (l: LedgerEntry) => l.walletName, sortValue: (l: LedgerEntry) => l.walletName }] : []),
    {
      id: "type",
      header: "Type",
      cell: (l) => (
        <span className="flex flex-wrap items-center gap-2">
          {tr(LEDGER_TYPE[l.type])}
          {l.estimated ? <EstimatedChip className="h-5 text-[11px]" /> : null}
          {onExplain && l.type === "usage_charge" ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onExplain(l);
              }}
              className="text-small font-medium text-primary underline-offset-4 hover:underline"
            >
              {tr("How was this charged?")}
            </button>
          ) : null}
        </span>
      ),
      sortValue: (l) => l.type,
    },
    {
      id: "esim",
      header: "eSIM",
      cell: (l) =>
        l.esimId ? (
          <Link href={`/esim/esims/${l.esimId}`} className="text-small hover:text-primary" onClick={(e) => e.stopPropagation()}>
            {l.esimName}
          </Link>
        ) : (
          <span className="text-fg-3">—</span>
        ),
      sortValue: (l) => l.esimName ?? "",
    },
    { id: "desc", header: "Description", cell: (l) => <span className="text-fg-2">{l.description}</span>, defaultHidden: true },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      cell: (l) => (
        <span className={cn("font-medium", l.type === "usage_outstanding" ? "text-danger" : toNumber(l.amount) > 0 ? "text-accent" : "")}>
          {formatSignedMoney(l.amount)}
        </span>
      ),
      sortValue: (l) => toNumber(l.amount),
    },
    { id: "balance", header: "Credit after", align: "right", cell: (l) => formatMoney(l.balanceAfter), sortValue: (l) => toNumber(l.balanceAfter) },
    { id: "ref", header: "Reference", cell: (l) => <span className="font-mono text-small text-fg-2">{l.reference}</span>, sortValue: (l) => l.reference },
  ];
}
