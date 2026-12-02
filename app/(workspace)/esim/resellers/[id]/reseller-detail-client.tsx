"use client";

import { FitPage, FitScroll } from "@/components/platform/fit-page";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ArrowLeft, MoreHorizontal, Pencil, Percent, Plus, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UsageAreaChart, usageSeries } from "@/components/platform/charts/charts";
import { ConfirmDialog } from "@/components/platform/confirm-dialog";
import { DataTable, type Column } from "@/components/platform/data-table";
import { DiscountForm } from "@/components/platform/discount-dialog";
import { esimColumns } from "@/components/platform/esim-columns";
import { Detail } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { EmptyState, StatBlock } from "@/components/platform/primitives";
import { EditResellerForm, MarkupForm, WalletCreditForm } from "@/components/platform/reseller-dialogs";
import { StatusChip } from "@/components/platform/status-chip";
import { ledgerColumns } from "@/components/platform/wallet-tables";
import { CreditBanner } from "@/components/platform/credit-banner";
import { ResellerCreditAlertsTab } from "@/components/platform/reseller-credit-notify";
import { CREDIT_STATUS } from "@/lib/platform/status";
import { creditTone, daysLeftText } from "@/lib/platform/credit";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { dashboardApi } from "@/lib/api/dashboard";
import { errorMessage } from "@/lib/api/errors";
import { esimsApi } from "@/lib/api/esims";
import { peopleApi } from "@/lib/api/people";
import { walletsApi } from "@/lib/api/wallets";
import type { ChargeQuery } from "@/lib/api/finance";
import { ChargeBreakdownSheet } from "@/components/platform/charge-breakdown";
import { formatAxisDate, formatDate, formatDateTime } from "@/lib/platform/dates";
import { useI18n } from "@/lib/i18n";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { enabledCount, RESELLER_MATRIX } from "@/lib/platform/permission-matrix";
import { periodFor } from "@/lib/platform/period";
import { RESELLER_STATUS, USER_STATUS } from "@/lib/platform/status-labels";
import type { Assistant, AuditEntry, Customer, Discount, InvoiceSummary, MarkupChange, Reseller } from "@/lib/platform/types";
import { InvoiceSheet, invoiceTitle } from "@/components/platform/invoice-view";
import { financeApi } from "@/lib/api/finance";
import { PricingSimulator } from "@/components/platform/pricing-simulator";
import { toUnit } from "@/lib/platform/units";

type Dialogs = "edit" | "markup" | "wallet" | "discount" | "status" | null;

/** Reseller detail (spec 8.15). */
export function ResellerDetailClient({ id }: { id: string }) {
  const params = useSearchParams();
  const { me, rules } = usePermission();
  const { t } = useI18n();
  const { data: r, error } = useResource(() => peopleApi.getReseller(id), [id]);
  const [dialog, setDialog] = useState<Dialogs>(null);
  // `?tab=credit` opens Credit alerts (the link in admins' credit notifications)
  const [tab, setTab] = useState(() => (params.get("tab") === "credit" ? "credit" : "overview"));
  const { run } = useAction();

  if (error)
    return (
      <EmptyState
        illustration="signal"
        title="Reseller not found"
        description={errorMessage(error)}
        action={
          <Button asChild variant="secondary">
            <Link href="/esim/resellers">{t("Back to resellers")}</Link>
          </Button>
        }
      />
    );

  const manage = rules.canManageResellers(me);
  return (
    <FitPage>
      <Button asChild variant="ghost" size="sm" className="-ml-2 self-start">
        <Link href="/esim/resellers">
          <ArrowLeft strokeWidth={1.5} />
          {t("Resellers")}
        </Link>
      </Button>

      {!r ? (
        <Skeleton className="h-44" />
      ) : (
        <GlassCard>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-title font-semibold">{r.companyName}</h1>
                <StatusChip status={RESELLER_STATUS[r.status]} />
              </div>
              <p className="mt-1 text-body text-fg-2">
                {r.contactName} · {r.email} · {r.phone}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {rules.canAdjustWallet(me) ? (
                <Button onClick={() => setDialog("wallet")}>
                  <Wallet strokeWidth={1.5} />
                  Top up wallet
                </Button>
              ) : null}
              {rules.canChangeMarkup(me) ? (
                <Button variant="secondary" onClick={() => setDialog("markup")}>
                  <Percent strokeWidth={1.5} />
                  Change markup
                </Button>
              ) : null}
              {manage ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="secondary" size="icon" aria-label="More actions">
                      <MoreHorizontal strokeWidth={1.5} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setDialog("edit")}>
                      <Pencil strokeWidth={1.5} />
                      Edit details
                    </DropdownMenuItem>
                    <DropdownMenuItem destructive={r.status === "active"} onSelect={() => setDialog("status")}>
                      {r.status === "active" ? "Suspend reseller" : "Reactivate reseller"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-6">
            <Detail label="Credit">
              <span className={`text-section font-semibold tabular ${creditTone(r.wallet.creditStatus)}`}>{formatMoney(r.wallet.credit)}</span>
              <span className="block text-small text-fg-3">{daysLeftText(r.wallet.daysLeft, r.wallet.creditStatus)}</span>
            </Detail>
            <Detail label="Credit status">
              <StatusChip status={CREDIT_STATUS[r.wallet.creditStatus]} />
            </Detail>
            <Detail label="Outstanding">
              <span className={toNumber(r.wallet.outstanding) > 0 ? "font-medium text-danger tabular" : "text-fg-3"}>{toNumber(r.wallet.outstanding) > 0 ? formatMoney(r.wallet.outstanding) : t("None")}</span>
            </Detail>
            {r.markupPercent !== null ? (
              <Detail label={rules.canChangeMarkup(me) ? "Markup" : "Markup (read only)"}>
                <span className="tabular">{r.markupPercent}%</span>
              </Detail>
            ) : null}
            <Detail label="Discount">{r.discountPercent ? t("{n}% on all package templates", { n: r.discountPercent }) : <span className="text-fg-3">{t("None")}</span>}</Detail>
          </dl>
          <CreditBanner className="mt-5" status={r.wallet.creditStatus} credit={r.wallet.credit} daysLeft={r.wallet.daysLeft} outstanding={r.wallet.outstanding} topupHref="/esim/topup-requests" />
        </GlassCard>
      )}

<FitScroll>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="esims">eSIMs</TabsTrigger>
            <TabsTrigger value="customers">Customers</TabsTrigger>
            <TabsTrigger value="wallet">Wallet and ledger</TabsTrigger>
            {rules.canSeeCreditNotifications(me) ? <TabsTrigger value="credit">Credit alerts</TabsTrigger> : null}
            {rules.canSeeMarkup(me) ? <TabsTrigger value="pricing">Pricing</TabsTrigger> : null}
            <TabsTrigger value="discounts">Discounts</TabsTrigger>
            <TabsTrigger value="assistants">Assistants</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
            <TabsTrigger value="audit">Audit trail</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="overview">{r ? <OverviewTab reseller={r} /> : null}</TabsContent>
        <TabsContent value="esims">{tab === "esims" ? <EsimsTab id={id} /> : null}</TabsContent>
        <TabsContent value="customers">{tab === "customers" ? <CustomersTab id={id} /> : null}</TabsContent>
        <TabsContent value="wallet">{tab === "wallet" && r ? <WalletTab reseller={r} /> : null}</TabsContent>
        <TabsContent value="credit">{tab === "credit" ? <ResellerCreditAlertsTab resellerId={id} /> : null}</TabsContent>
        <TabsContent value="pricing">{tab === "pricing" && r ? <PricingTab reseller={r} /> : null}</TabsContent>
        <TabsContent value="discounts">{tab === "discounts" ? <DiscountsTab id={id} onAdd={rules.canEditDiscounts(me) ? () => setDialog("discount") : undefined} /> : null}</TabsContent>
        <TabsContent value="assistants">{tab === "assistants" ? <AssistantsTab id={id} /> : null}</TabsContent>
        <TabsContent value="documents">{tab === "documents" && r ? <DocumentsTab reseller={r} /> : null}</TabsContent>
        <TabsContent value="audit">{tab === "audit" ? <AuditTab id={id} /> : null}</TabsContent>
      </Tabs>

      {r ? (
        <>
          <Dialog open={dialog === "edit" || dialog === "markup" || dialog === "wallet" || dialog === "discount"} onOpenChange={(o) => !o && setDialog(null)}>
            <DialogContent className="sm:max-w-xl">
              {dialog === "edit" ? <EditResellerForm reseller={r} onDone={() => setDialog(null)} /> : null}
              {dialog === "markup" ? <MarkupForm reseller={r} onDone={() => setDialog(null)} /> : null}
              {dialog === "wallet" ? <WalletCreditForm reseller={r} onDone={() => setDialog(null)} /> : null}
              {dialog === "discount" ? <DiscountForm discount={null} resellerId={r.id} onDone={() => setDialog(null)} /> : null}
            </DialogContent>
          </Dialog>
          <ConfirmDialog
            open={dialog === "status"}
            onOpenChange={(o) => !o && setDialog(null)}
            title={t(r.status === "active" ? "Suspend {name}?" : "Reactivate {name}?", { name: r.companyName })}
            description={
              r.status === "active"
                ? "The whole team loses access at once and nothing can be sold. Their eSIMs keep working; running packages keep being charged."
                : "The reseller and their assistants can sign in and sell again."
            }
            confirmLabel={r.status === "active" ? "Suspend reseller" : "Reactivate reseller"}
            destructive={r.status === "active"}
            requireReason
            onConfirm={async ({ reason }) => {
              const next = r.status === "active" ? "suspended" : "active";
              const res = await run(() => peopleApi.setResellerStatus(r.id, { status: next, reason: reason ?? "" }), { success: t(next === "suspended" ? "Reseller suspended" : "Reseller reactivated") });
              if (res.ok) setDialog(null);
            }}
          />
        </>
      ) : null}
      </FitScroll>
    </FitPage>
  );
}

function OverviewTab({ reseller }: { reseller: Reseller }) {
  const { t, locale } = useI18n();
  const period = useMemo(() => periodFor("30d"), []);
  const { data } = useResource(() => dashboardApi.getDashboard(period, { resellerId: reseller.id }), [reseller.id]);
  const usage = usageSeries((data?.usage ?? []).map((u) => ({ label: formatAxisDate(u.bucket), value: Math.round(toUnit(u.finalBytes + u.estimatedBytes, "GB") * 100) / 100, estimated: u.estimatedBytes > 0 })));
  return (
    <div className="flex flex-col gap-4">
      <GlassCard className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <StatBlock label="eSIMs" value={reseller.esimCount} />
        <StatBlock label="Active eSIMs" value={data?.stats.activeEsims ?? 0} loading={!data} />
        <StatBlock label="Data used, 30 days" value={data ? toUnit(data.stats.dataUsedBytes, "GB") : 0} format={(n) => (n === 0 ? "0 GB" : `${n.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB`)} loading={!data} />
        <StatBlock label="Customers" value={reseller.customerCount} />
      </GlassCard>
      <UsageAreaChart data={usage} unit="GB" title={t("Data usage, last 30 days")} description={t("GB per day; the dashed part is estimated until the nightly report")} />
    </div>
  );
}

function EsimsTab({ id }: { id: string }) {
  const router = useRouter();
  const { data, loading, error } = useResource(() => esimsApi.listEsims({ resellerId: id }), [id]);
  return (
    <DataTable
      rows={data?.data}
      loading={loading}
      error={error}
      columns={esimColumns({ reseller: false })}
      rowKey={(e) => e.id}
      onRowClick={(e) => router.push(`/esim/esims/${e.id}`)}
      caption="eSIMs"
      empty={{ title: "No eSIMs yet", description: "eSIMs this reseller sells appear here.", illustration: "sim" }}
    />
  );
}

function CustomersTab({ id }: { id: string }) {
  const router = useRouter();
  const { data, loading, error } = useResource(() => peopleApi.listCustomers({ resellerId: id }), [id]);
  const columns: Column<Customer>[] = [
    { id: "name", header: "Name", cell: (c) => <span className="font-medium">{c.name}</span>, sortValue: (c) => c.name, hideable: false },
    { id: "email", header: "Email", cell: (c) => c.email, sortValue: (c) => c.email },
    { id: "phone", header: "Phone", cell: (c) => c.phone },
    { id: "esims", header: "eSIMs", align: "right", cell: (c) => c.esimCount, sortValue: (c) => c.esimCount },
    { id: "since", header: "Since", cell: (c) => formatDate(c.createdAt), sortValue: (c) => c.createdAt },
  ];
  return <DataTable rows={data} loading={loading} error={error} columns={columns} rowKey={(c) => c.id} onRowClick={(c) => router.push(`/esim/customers/${c.id}`)} caption="Customers" empty={{ title: "No customers yet", description: "Customers are added when selling an eSIM." }} />;
}

function WalletTab({ reseller }: { reseller: Reseller }) {
  const walletId = reseller.wallet.walletId;
  const ledger = useResource(() => walletsApi.listTransactions({ walletId, pageSize: 100 }), [walletId]);
  const [explain, setExplain] = useState<ChargeQuery | null>(null);
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-6">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-section font-semibold">{t("Transactions")}</h2>
          <Button asChild variant="link" size="sm">
            <Link href={`/esim/wallets/${walletId}`}>{t("Open the wallet")}</Link>
          </Button>
        </div>
        <DataTable rows={ledger.data?.data} loading={ledger.loading} columns={ledgerColumns({ wallet: false, onExplain: (l) => setExplain({ walletId: l.walletId, date: l.reference.slice(3, 13) }) })} rowKey={(l) => l.id} pageSize={10} caption="Transactions" empty={{ title: "No transactions", description: "Top-ups and usage charges appear here." }} />
      </section>
      <ChargeBreakdownSheet query={explain} onOpenChange={(o) => !o && setExplain(null)} />
    </div>
  );
}

/** How this reseller's prices are made: the simulator fixed to them, and their markup history. */
function PricingTab({ reseller }: { reseller: Reseller }) {
  const history = useResource(() => financeApi.listMarkupHistory(reseller.id), [reseller.id]);
  const { t } = useI18n();
  const cols: Column<MarkupChange>[] = [
    { id: "when", header: "Changed", cell: (m) => <span className="text-fg-2">{formatDate(m.changedAt)}</span>, sortValue: (m) => m.changedAt, hideable: false },
    { id: "change", header: "Markup", cell: (m) => (m.previousPercent === null ? t("{n}% (starting)", { n: m.markupPercent }) : <span className="font-medium">{m.previousPercent}% → {m.markupPercent}%</span>) },
    { id: "from", header: "Effective from", cell: (m) => formatDateTime(m.effectiveAt), sortValue: (m) => m.effectiveAt },
    { id: "who", header: "By", cell: (m) => m.changedBy },
    { id: "reason", header: "Reason", cell: (m) => <span className="text-fg-2">{m.reason}</span>, className: "whitespace-normal min-w-48" },
  ];
  return (
    <div className="flex flex-col gap-6">
      <PricingSimulator resellerId={reseller.id} />
      <section>
        <h2 className="mb-1 text-section font-semibold">{t("Markup history")}</h2>
        <p className="mb-3 text-small text-fg-2">{t("A change applies to usage rated from then on; charges already made keep the markup of their day.")}</p>
        <DataTable rows={history.data} loading={history.loading} columns={cols} rowKey={(m) => m.id} defaultSort={{ id: "when", desc: true }} caption="Markup history" />
      </section>
    </div>
  );
}

function DiscountsTab({ id, onAdd }: { id: string; onAdd?: () => void }) {
  const { data, loading } = useResource(() => catalogueApi.listDiscounts(), ["discounts"]);
  const rows = (data ?? []).filter((d) => d.resellerId === id);
  const { t, name } = useI18n();
  const columns: Column<Discount>[] = [
    { id: "plan", header: "Applies to", cell: (d) => (d.planName ? name(d.planName) : t("All package templates")), hideable: false },
    { id: "pct", header: "Discount", align: "right", cell: (d) => `${d.percent}%` },
    { id: "since", header: "Since", cell: (d) => formatDate(d.createdAt) },
  ];
  return (
    <DataTable
      rows={data ? rows : undefined}
      loading={loading}
      columns={columns}
      rowKey={(d) => d.id}
      caption="Discounts"
      actions={
        onAdd ? (
          <Button size="sm" onClick={onAdd}>
            <Plus strokeWidth={1.75} />
            Add discount
          </Button>
        ) : undefined
      }
      empty={{ title: "No discounts", description: "This reseller pays the full markup price.", illustration: "signal" }}
    />
  );
}

function AssistantsTab({ id }: { id: string }) {
  const { data, loading } = useResource(() => peopleApi.listAssistants({ resellerId: id }), [id]);
  const { t, relative } = useI18n();
  const columns: Column<Assistant>[] = [
    { id: "name", header: "Name", cell: (a) => <span className="flex flex-col"><span className="font-medium">{a.fullName}</span><span className="text-small text-fg-3">{a.username}</span></span>, sortValue: (a) => a.fullName, hideable: false },
    { id: "status", header: "Status", cell: (a) => <StatusChip status={USER_STATUS[a.status]} /> },
    { id: "areas", header: "Access", cell: (a) => { const c = enabledCount(a.grants, RESELLER_MATRIX); return t("{enabled} of {total} areas", { enabled: c.enabled, total: c.total }); } },
    { id: "last", header: "Last sign-in", cell: (a) => <span className="text-fg-2">{a.lastSignInAt ? relative(a.lastSignInAt, new Date()) : t("Never")}</span> },
  ];
  return <DataTable rows={data} loading={loading} columns={columns} rowKey={(a) => a.id} caption="Assistants" empty={{ title: "No assistants", description: "The reseller adds assistants from their Team page." }} />;
}

/** The reseller's statements and receipts: the same documents, numbers and PDFs as the Invoices page. */
function DocumentsTab({ reseller }: { reseller: Reseller }) {
  const { data, loading } = useResource(() => financeApi.listInvoices({ resellerId: reseller.id }), [reseller.id]);
  const [open, setOpen] = useState<InvoiceSummary | null>(null);
  const { t, name, locale } = useI18n();
  const columns: Column<InvoiceSummary>[] = [
    { id: "number", header: "Number", cell: (d) => <span className="font-mono text-small">{d.number}</span>, sortValue: (d) => d.number, hideable: false },
    { id: "title", header: "Document", cell: (d) => invoiceTitle(d, t, name, locale), sortValue: (d) => d.title },
    { id: "amount", header: "Amount", align: "right", cell: (d) => formatMoney(d.amount), sortValue: (d) => toNumber(d.amount) },
    { id: "issued", header: "Issued", cell: (d) => formatDate(d.issuedAt), sortValue: (d) => d.issuedAt },
  ];
  return (
    <>
      <DataTable
        rows={data}
        loading={loading}
        columns={columns}
        rowKey={(d) => d.id}
        onRowClick={setOpen}
        defaultSort={{ id: "issued", desc: true }}
        caption="Documents"
        toolbar={<p className="text-small text-fg-3">{t("Open a document to see its lines; every PDF carries a “Downloaded by” watermark, and downloads are audit-logged.")}</p>}
        empty={{ title: "No documents yet", description: "Statements are issued monthly; receipts when a top-up is approved." }}
      />
      <InvoiceSheet doc={open} onOpenChange={(o) => !o && setOpen(null)} />
    </>
  );
}

function AuditTab({ id }: { id: string }) {
  const { data, loading } = useResource(() => peopleApi.listResellerAudit(id), [id]);
  const { relative } = useI18n();
  const columns: Column<AuditEntry>[] = [
    { id: "at", header: "When", cell: (a) => <span className="text-fg-2" title={formatDateTime(a.createdAt)}>{relative(a.createdAt, new Date())}</span>, sortValue: (a) => a.createdAt, hideable: false },
    { id: "who", header: "Who", cell: (a) => a.actor, sortValue: (a) => a.actor },
    { id: "what", header: "What", cell: (a) => a.summary },
    { id: "action", header: "Action", cell: (a) => <span className="font-mono text-small text-fg-3">{a.action}</span>, defaultHidden: true },
  ];
  return <DataTable rows={data} loading={loading} columns={columns} rowKey={(a) => a.id} defaultSort={{ id: "at", desc: true }} caption="Audit trail" empty={{ title: "Nothing recorded yet", description: "Changes to this reseller appear here." }} />;
}

