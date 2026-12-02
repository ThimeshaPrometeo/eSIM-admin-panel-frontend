"use client";

import { FitPage } from "@/components/platform/fit-page";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CreditAlertsTable } from "@/components/platform/credit-alerts-table";
import { ViewSwitch } from "@/components/platform/credit-notify-fields";
import { CreditNotifySettingsPanel } from "@/components/platform/credit-notify-settings";
import { SentNotificationsTable } from "@/components/platform/sent-notifications";
import { DataTable, type Column } from "@/components/platform/data-table";
import { FilterSelect, SearchInput } from "@/components/platform/fields";
import { PageHeader } from "@/components/platform/primitives";
import { CreateResellerForm } from "@/components/platform/reseller-dialogs";
import { StatusChip } from "@/components/platform/status-chip";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { peopleApi } from "@/lib/api/people";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { RESELLER_STATUS } from "@/lib/platform/status-labels";
import { CREDIT_STATUS, type CreditStatus } from "@/lib/platform/status";
import { creditTone, daysLeftShort } from "@/lib/platform/credit";
import type { Reseller } from "@/lib/platform/types";

const CREDIT_VALUES = ["ok", "low", "critical", "stopped"] as const;
const CREDIT_VIEWS = [
  ["levels", "Credit levels"],
  ["settings", "Notification settings"],
  ["sent", "Sent notifications"],
] as const;
type CreditView = (typeof CREDIT_VIEWS)[number][0];

/**
 * Reseller management (spec 8.15): the resellers, and "Credit alerts" (every
 * reseller's credit and status). Markup is shown to admins (and staff
 * read-only), never to resellers. `?tab=credit&status=stopped` opens the tab;
 * `&view=settings` its notification settings, `&view=sent` the sent log.
 */
export function ResellersClient() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab") === "credit" ? "credit" : "list";
  const creditParam = params.get("status");
  const creditStatus = (CREDIT_VALUES as readonly string[]).includes(creditParam ?? "") ? (creditParam as CreditStatus) : null;
  const viewParam = params.get("view");
  const view: CreditView = viewParam === "settings" || viewParam === "sent" ? viewParam : "levels";
  const go = (next: { tab?: string; status?: string | null; view?: CreditView }) => {
    const sp = new URLSearchParams();
    const tb = next.tab ?? tab;
    if (tb === "credit") sp.set("tab", "credit");
    const vw = next.view ?? (next.tab ? "levels" : view);
    if (tb === "credit" && vw !== "levels") sp.set("view", vw);
    const st = next.status === undefined ? creditStatus : next.status;
    if (tb === "credit" && vw === "levels" && st) sp.set("status", st);
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`, { scroll: false });
  };
  const { me, rules } = usePermission();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"active" | "suspended" | null>(null);
  const { data, loading, error } = useResource(() => peopleApi.listResellers({ q, status }), [q, status]);
  const [creating, setCreating] = useState(false);
  const showMarkup = rules.canSeeMarkup(me);

  const columns: Column<Reseller>[] = [
    {
      id: "company",
      header: "Company",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium">{r.companyName}</span>
          <span className="text-small text-fg-3">{r.contactName}</span>
        </span>
      ),
      sortValue: (r) => r.companyName,
      hideable: false,
    },
    { id: "status", header: "Status", cell: (r) => <StatusChip status={RESELLER_STATUS[r.status]} />, sortValue: (r) => r.status },
    ...(showMarkup ? [{ id: "markup", header: "Markup", align: "right" as const, cell: (r: Reseller) => `${r.markupPercent}%`, sortValue: (r: Reseller) => r.markupPercent }] : []),
    { id: "discount", header: "Discount", align: "right", cell: (r) => (r.discountPercent ? `${r.discountPercent}%` : <span className="text-fg-3">—</span>), sortValue: (r) => r.discountPercent ?? 0 },
    { id: "credit", header: "Credit", align: "right", cell: (r) => <span className={creditTone(r.wallet.creditStatus)}>{formatMoney(r.wallet.credit)}</span>, sortValue: (r) => toNumber(r.wallet.credit) },
    { id: "creditStatus", header: "Credit status", cell: (r) => <StatusChip status={CREDIT_STATUS[r.wallet.creditStatus]} />, sortValue: (r) => r.wallet.creditStatus },
    { id: "days", header: "Days left", align: "right", cell: (r) => <span className="text-fg-2">{daysLeftShort(r.wallet.daysLeft, r.wallet.creditStatus)}</span>, sortValue: (r) => r.wallet.daysLeft ?? 1e9, defaultHidden: true },
    {
      id: "outstanding",
      header: "Outstanding",
      align: "right",
      cell: (r) => (toNumber(r.wallet.outstanding) > 0 ? <span className="font-medium text-danger">{formatMoney(r.wallet.outstanding)}</span> : <span className="text-fg-3">—</span>),
      sortValue: (r) => toNumber(r.wallet.outstanding),
    },
    { id: "esims", header: "eSIMs", align: "right", cell: (r) => r.esimCount, sortValue: (r) => r.esimCount },
    { id: "assistants", header: "Assistants", align: "right", cell: (r) => r.assistantCount, sortValue: (r) => r.assistantCount },
  ];

  return (
    <FitPage>
      <PageHeader
        title="Resellers"
        description="Businesses that sell your eSIMs. They pay per MB at the supplier price plus their markup, less any discount."
        actions={
          rules.canManageResellers(me) ? (
            <Button onClick={() => setCreating(true)}>
              <Plus strokeWidth={1.75} />
              Create reseller
            </Button>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={tab} onValueChange={(v) => go({ tab: v, status: null })}>
          <TabsList>
            <TabsTrigger value="list">Resellers</TabsTrigger>
            <TabsTrigger value="credit">Credit alerts</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab === "credit" && rules.canSeeCreditNotifications(me) ? <ViewSwitch label="Credit alerts" value={view} onChange={(v) => go({ view: v, status: null })} options={CREDIT_VIEWS} className="self-center" /> : null}
      </div>
      {tab === "credit" && view === "settings" && rules.canSeeCreditNotifications(me) ? (
        <CreditNotifySettingsPanel />
      ) : tab === "credit" && view === "sent" && rules.canSeeCreditNotifications(me) ? (
        <SentNotificationsTable showReseller />
      ) : tab === "credit" ? <CreditAlertsTable status={creditStatus} onStatus={(st) => go({ status: st })} /> : (
      <DataTable
        rows={data}
        loading={loading}
        error={error}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={(r) => router.push(`/esim/resellers/${r.id}`)}
        defaultSort={{ id: "esims", desc: true }}
        caption="Resellers"
        toolbar={
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Search company or contact" />
            <FilterSelect label="Status" value={status} onChange={setStatus} all="All statuses" options={[{ value: "active", label: "Active" }, { value: "suspended", label: "Suspended" }]} />
          </>
        }
        empty={{ title: "No resellers match", description: "Try another search or status.", illustration: "signal" }}
      />
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-2xl">
          {creating ? (
            <CreateResellerForm
              onDone={(r) => {
                setCreating(false);
                if (r) router.push(`/esim/resellers/${r.id}`);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </FitPage>
  );
}
