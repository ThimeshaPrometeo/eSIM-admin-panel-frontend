"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";
import { ArrowLeft, ArrowRightLeft, Download, Eye, FileDown, Mail, MoreHorizontal, PauseCircle, Pencil, PlayCircle, Plus, Power, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { UsageAreaChart, usageSeries } from "@/components/platform/charts/charts";
import { ConfirmDialog } from "@/components/platform/confirm-dialog";
import { DataTable, type Column } from "@/components/platform/data-table";
import { AddDataDialog, EmailQrDialog, ExtendPlanDialog } from "@/components/platform/esim-dialogs";
import { EsimCard } from "@/components/platform/esim-card";
import { ChangeCustomerDialog, DeviceCard, EsimStatusLine, EsimTitle, SupportTools, TransferDialog } from "@/components/platform/esim-sections";
import { PackagesView } from "@/components/platform/esim-packages";
import { CopyButton, Detail, UnitSelect } from "@/components/platform/fields";
import { GlassCard, SectionCard } from "@/components/platform/glass-card";
import { EmptyState } from "@/components/platform/primitives";
import { EstimatedChip } from "@/components/platform/status-chip";
import { usePlatform } from "@/contexts/platform-context";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { FIT_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { logDownload } from "@/lib/api/audit";
import { errorMessage } from "@/lib/api/errors";
import { esimsApi } from "@/lib/api/esims";
import type { ChargeQuery } from "@/lib/api/finance";
import { ChargeBreakdownSheet } from "@/components/platform/charge-breakdown";
import { exportCsv, exportPdf, type ExportColumn } from "@/lib/exports";
import { countryFlag } from "@/lib/platform/coverage";
import { addDays, dateInZone, formatAxisDate, formatDate, formatDateTime } from "@/lib/platform/dates";
import { formatMoney, toNumber } from "@/lib/platform/money";
import { isLive } from "@/lib/platform/plan-state";
import { esimDisplayName, packageUsageOrder, usedFirst } from "@/lib/platform/esim-rules";
import { esimStatus } from "@/lib/platform/status";
import type { EsimActivity, EsimCredentials, EsimPlan, UsageByNetwork } from "@/lib/platform/types";
import { formatBytes, toUnit, type DataUnit } from "@/lib/platform/units";
import { useI18n, type T } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Confirm =
  | { kind: "suspend" | "reactivate" | "eol" }
  | { kind: "block" | "unblock" | "delete"; plan: EsimPlan }
  | null;


/** eSIM detail (spec 8.3, 8.4). */
export function EsimDetailClient({ id }: { id: string }) {
  const { me } = usePlatform();
  const { rules, can } = usePermission();
  const { data: e, error } = useResource(() => esimsApi.getEsim(id), [id]);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [extend, setExtend] = useState<EsimPlan | null>(null);
  const [addData, setAddData] = useState<EsimPlan | null>(null);
  const [emailQr, setEmailQr] = useState(false);
  const [creds, setCreds] = useState<EsimCredentials | null>(null);
  const [explain, setExplain] = useState<ChargeQuery | null>(null);
  const [changeCustomer, setChangeCustomer] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [editingLabel, setEditingLabel] = useState(false);
  const qrCanvas = useRef<HTMLDivElement>(null);
  const { run, pending } = useAction();
  const fit = useMediaQuery(FIT_QUERY);
  const [tab, setTab] = useState("plans");
  const { t, name: pkgName } = useI18n();

  if (error)
    return (
      <EmptyState
        illustration="sim"
        title="eSIM not found"
        description={errorMessage(error)}
        action={
          <Button asChild variant="secondary">
            <Link href="/esim/esims">{t("Back to eSIMs")}</Link>
          </Button>
        }
      />
    );

  const live = e?.plans.filter((p) => isLive(p.state)) ?? [];
  const ordered = e ? packageUsageOrder(e.plans) : [];
  const main = (e && usedFirst(e.plans)) ?? live[0] ?? ordered[0];
  const eol = e?.status === "END_OF_LIFE";
  const suspended = e?.status === "SUSPENDED";
  const canManage = rules.canManageEsims(me);
  const canPlans = rules.canManagePlansOnEsim(me);

  const downloadQr = () => {
    const canvas = qrCanvas.current?.querySelector("canvas");
    if (!canvas || !e) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `esim-${e.iccid}.png`;
    a.click();
    toast.success(t("QR code downloaded"));
  };

  if (!e) return <Skeleton className="h-[70dvh]" />;

  const name = esimDisplayName(e);
  const canLabel = rules.canEditEsimLabel(me) && !eol;
  const canCustomer = rules.canChangeEsimCustomer(me) && !eol;
  const moreItems = !eol && (canCustomer || canLabel || rules.canTransferEsim(me) || rules.canSetEndOfLife(me));
  const titleBlock = (
    <div className="flex min-w-0 flex-col gap-1.5">
      <EsimTitle key={`${e.id}:${e.label ?? ""}:${editingLabel}`} e={e} canEdit={canLabel} editing={editingLabel} onEditingChange={setEditingLabel} />
      <EsimStatusLine e={e} />
    </div>
  );
  // one row: primary, secondary, and everything else under More
  const actionBar = (
    <div className="flex flex-nowrap items-center gap-2" data-testid="action-row">
      {rules.canSell(me) && !eol ? (
        <Button asChild size="sm" className="min-w-0">
          <Link href={`/esim/sell?esim=${e.id}`}>
            <Plus strokeWidth={1.75} />
            {t("Assign package")}
          </Link>
        </Button>
      ) : null}
      {canManage && !eol ? (
        suspended ? (
          rules.canReactivate(me, e.suspendedBy) ? (
            <Button variant="secondary" size="sm" className="min-w-0" onClick={() => setConfirm({ kind: "reactivate" })}>
              <PlayCircle strokeWidth={1.5} />
              Reactivate
            </Button>
          ) : null
        ) : (
          <Button variant="secondary" size="sm" className="min-w-0" onClick={() => setConfirm({ kind: "suspend" })}>
            <PauseCircle strokeWidth={1.5} />
            Suspend eSIM
          </Button>
        )
      ) : null}
      {moreItems ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="icon-sm" className="shrink-0" aria-label="More actions">
              <MoreHorizontal strokeWidth={1.5} />
            </Button>
          </DropdownMenuTrigger>
          {/* the chosen item moves focus itself (dialog, or the label field), so don't return it to this button */}
          <DropdownMenuContent align="end" onCloseAutoFocus={(ev) => ev.preventDefault()}>
            {canCustomer ? (
              <DropdownMenuItem onSelect={() => setChangeCustomer(true)}>
                <UserRound strokeWidth={1.5} />
                Change customer
              </DropdownMenuItem>
            ) : null}
            {canLabel ? (
              <DropdownMenuItem onSelect={() => setEditingLabel(true)}>
                <Pencil strokeWidth={1.5} />
                Edit label
              </DropdownMenuItem>
            ) : null}
            {rules.canTransferEsim(me) ? (
              <DropdownMenuItem onSelect={() => setTransfer(true)}>
                <ArrowRightLeft strokeWidth={1.5} />
                Transfer eSIM
              </DropdownMenuItem>
            ) : null}
            {rules.canSetEndOfLife(me) ? (
              <>
                {canCustomer || canLabel || rules.canTransferEsim(me) ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem destructive onSelect={() => setConfirm({ kind: "eol" })}>
                  <Power strokeWidth={1.5} />
                  Set end of life
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
  const noticeBlock = (
    <>
      {suspended && !rules.canReactivate(me, e.suspendedBy) ? (
        <p className="rounded-control border border-border bg-surface-2/60 px-4 py-3 text-body text-fg-2">
          {e.suspendedBy === "rule" ? t("An alert rule suspended this eSIM.") : t("An administrator suspended this eSIM.")} {t("Only an administrator can reactivate it.")}
        </p>
      ) : null}
      {eol ? <p className="rounded-control border border-border bg-surface-2/60 px-4 py-3 text-body text-fg-2">{t("This eSIM is at end of life. Only the supplier can re-enable it.")}</p> : null}
    </>
  );
  // the customer's name is already the title; it repeats here only when a label follows it there
  const detailList = (
    <dl className="grid grid-cols-2 gap-x-5 gap-y-4" data-testid="esim-details">
      {e.resellerName !== null || rules.isTenantUser(me) ? <Detail label="Reseller">{e.resellerName ?? t("Direct sale")}</Detail> : null}
      <Detail label="Customer">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          {!e.customerId ? <span className="text-fg-3">{t("None")}</span> : e.label ? <span className="min-w-0 truncate">{e.customerName}</span> : null}
          {canCustomer ? (
            <Button variant="link" size="sm" className="h-auto shrink-0 px-0" onClick={() => setChangeCustomer(true)}>
              Change
            </Button>
          ) : null}
        </span>
        {e.customerEmail ? (
          <span className="block truncate text-small text-fg-3" title={e.customerEmail}>
            {e.customerEmail}
          </span>
        ) : null}
      </Detail>
      <Detail label="eSIM sponsor">{e.sponsor}</Detail>
      <Detail label="Sold">{formatDate(e.createdAt)}</Detail>
    </dl>
  );
  const identifiersCard = (
    <SectionCard title="SIM identifiers" description="The supplier's names for this eSIM.">
      <dl className="grid gap-4 sm:grid-cols-3" data-testid="sim-identifiers">
        <div className="min-w-0">
          <dt className="text-small text-fg-3">ICCID</dt>
          <dd className="flex items-center gap-1">
            <span className="min-w-0 break-all font-mono text-small tabular" data-testid="esim-iccid">{e.iccid}</span>
            <CopyButton value={e.iccid} label="Copy ICCID" />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-small text-fg-3">{t("Supplier SIM name")}</dt>
          <dd className="break-all font-mono text-small" data-testid="sim-name">{e.simName}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-small text-fg-3">{t("Subscriber ID")}</dt>
          <dd className="font-mono text-small tabular" data-testid="subscriber-id">{e.subscriberId || "—"}</dd>
        </div>
      </dl>
    </SectionCard>
  );
  const installCard = (
          <SectionCard
            title="Install details"
            description="Scan the QR code, or enter the details by hand on the phone."
            actions={
              <>
                <Button variant="secondary" size="sm" onClick={downloadQr}>
                  <Download strokeWidth={1.5} />
                  QR code
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setEmailQr(true)}>
                  <Mail strokeWidth={1.5} />
                  Email
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-5 sm:flex-row">
              <div className="shrink-0 self-start rounded-control bg-white p-3" aria-label={t("QR code for installing this eSIM")} role="img">
                <QRCodeSVG value={e.lpa} size={132} level="M" />
              </div>
              <div ref={qrCanvas} className="hidden" aria-hidden="true">
                <QRCodeCanvas value={e.lpa} size={512} level="M" marginSize={4} />
              </div>
              <dl className="flex min-w-0 flex-col gap-3">
                {[
                  ["Activation code", e.activationCode],
                  ["SM-DP+ address", e.smdpAddress],
                  ["LPA string", e.lpa],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-small text-fg-3">{t(label!)}</dt>
                    <dd className="flex items-center gap-1">
                      <span className="min-w-0 break-all font-mono text-small">{value}</span>
                      <CopyButton value={value!} label={t("Copy {what}", { what: t(label!) })} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </SectionCard>
  );
  const pinCard = (
          <SectionCard title="PIN and PUK" description="Read live from the supplier when you ask; never stored. Every view is recorded.">
            {creds ? (
              <dl className="grid grid-cols-2 gap-4">
                {(
                  [
                    ["PIN 1", creds.pin1],
                    ["PUK 1", creds.puk1],
                    ["PIN 2", creds.pin2],
                    ["PUK 2", creds.puk2],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-small text-fg-3">{label}</dt>
                    <dd className="flex items-center gap-1 font-mono text-section tabular">
                      {value}
                      <CopyButton value={value} label={t("Copy {what}", { what: label })} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <Button
                variant="secondary"
                disabled={pending}
                onClick={async () => {
                  const r = await run(() => esimsApi.getEsimCredentials(e.id), { silent: false });
                  if (r.ok) setCreds(r.result);
                }}
              >
                <Eye strokeWidth={1.5} />
                Show PIN and PUK
              </Button>
            )}
          </SectionCard>
  );
  const plansSection = (
    <PackagesView
      plans={e.plans}
      eol={eol}
      handlers={{
        onExtend: canPlans ? setExtend : undefined,
        onAddData: canPlans ? setAddData : undefined,
        onBlock: canPlans ? (p) => setConfirm({ kind: p.state === "blocked_by_admin" ? "unblock" : "block", plan: p }) : undefined,
        onDelete: rules.canDeletePlans(me) ? (p) => setConfirm({ kind: "delete", plan: p }) : undefined,
        onExplain: (p) => setExplain({ packageId: p.id }),
      }}
    />
  );
  const usageSection = can("usage") ? <UsageSection id={e.id} iccid={e.iccid} /> : null;
  const deviceCard = <DeviceCard key={e.id} e={e} />;
  const supportSection = e.support && rules.canUseSupportTools(me) ? <SupportTools key={`${e.id}:${e.support.speedLimitKbps}:${e.support.dataEnabled}`} e={e} /> : null;
  const dialogLayer = (
    <>
      <ChargeBreakdownSheet query={explain} onOpenChange={(o) => !o && setExplain(null)} />
        <>
          <ExtendPlanDialog esimId={e.id} plan={extend} onOpenChange={(o) => !o && setExtend(null)} />
          <AddDataDialog esimId={e.id} plan={addData} onOpenChange={(o) => !o && setAddData(null)} />
          <EmailQrDialog esimId={e.id} open={emailQr} onOpenChange={setEmailQr} defaultEmail={e.customerEmail} />
          <ChangeCustomerDialog e={e} open={changeCustomer} onOpenChange={setChangeCustomer} scoped={rules.isTenantUser(me)} />
          {rules.canTransferEsim(me) ? <TransferDialog e={e} open={transfer} onOpenChange={setTransfer} /> : null}
          <ConfirmDialog
            open={!!confirm}
            onOpenChange={(o) => !o && setConfirm(null)}
            {...confirmProps(confirm, e.iccid, name, t, pkgName)}
            onConfirm={async ({ reason }) => {
              if (!confirm) return;
              const r = await run(
                () => {
                  switch (confirm.kind) {
                    case "suspend":
                      return esimsApi.suspendEsim(e.id, { reason });
                    case "reactivate":
                      return esimsApi.reactivateEsim(e.id, { reason });
                    case "eol":
                      return esimsApi.setEndOfLife(e.id, { reason: reason ?? "", confirmation: e.iccid });
                    case "block":
                    case "unblock":
                      return esimsApi.setPackageBlocked(e.id, confirm.plan.id, { blocked: confirm.kind === "block", reason: reason ?? "" });
                    case "delete":
                      return esimsApi.deletePackage(e.id, confirm.plan.id, { reason: reason ?? "" });
                  }
                },
                { success: t(SUCCESS[confirm.kind]) },
              );
              if (r.ok) setConfirm(null);
            }}
          />
        </>
    </>
  );
  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 self-start">
      <Link href="/esim/esims">
        <ArrowLeft strokeWidth={1.5} />
        eSIMs
      </Link>
    </Button>
  );
  const card = (
    <EsimCard
      iccid={e.iccid}
      planName={main ? pkgName(main.name) : t("No package")}
      lpa={e.lpa}
      usedBytes={main?.usedBytes ?? 0}
      limitBytes={main?.limitBytes ?? 0}
      statusLabel={t(esimStatus(e.status, e.suspendedBy).label)}
      iccidAction={<CopyButton value={e.iccid} label="Copy ICCID" className="size-6 [&_svg]:size-3.5" />}
    />
  );

  // Desktop: one screen. The eSIM on the left; plans, usage, install details and activity as tabs on the right.
  if (fit)
    return (
      <div className="grid h-[calc(100dvh-104px)] min-h-[560px] grid-cols-[388px_1fr] gap-4 2xl:grid-cols-[400px_1fr]">
        <GlassCard className="flex min-h-0 flex-col gap-4 overflow-y-auto" data-testid="esim-left">
          {back}
          {card}
          {titleBlock}
          {actionBar}
          {noticeBlock}
          <div className="border-t border-border pt-4">{detailList}</div>
        </GlassCard>
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 min-w-0 flex-col">
          <TabsList className="self-start">
            <TabsTrigger value="plans">{t("Packages ({n})", { n: e.plans.length })}</TabsTrigger>
            {usageSection ? <TabsTrigger value="usage">Usage</TabsTrigger> : null}
            <TabsTrigger value="install">Install and device</TabsTrigger>
            {supportSection ? <TabsTrigger value="support">Support tools</TabsTrigger> : null}
            <TabsTrigger value="activity">Activity</TabsTrigger>
          </TabsList>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto pb-2 pr-1">
            {tab === "plans" ? plansSection : tab === "usage" ? usageSection : tab === "install" ? <div className="grid gap-4 2xl:grid-cols-2"><div className="2xl:col-span-2">{installCard}</div><div className="2xl:col-span-2">{identifiersCard}</div>{deviceCard}{pinCard}</div> : tab === "support" ? supportSection : <ActivitySection id={e.id} />}
          </div>
        </Tabs>
        {dialogLayer}
      </div>
    );

  // Phones, tablets and short screens: stacked.
  return (
    <div className="flex flex-col gap-6">
      {back}
      <GlassCard className="grid gap-8 lg:grid-cols-[minmax(0,420px)_1fr] lg:items-center">
        <div className="mx-auto w-full max-w-[420px]">{card}</div>
        <div className="flex min-w-0 flex-col gap-6">
          {titleBlock}
          {actionBar}
          {noticeBlock}
          {detailList}
        </div>
      </GlassCard>
      {plansSection}
      <div className="grid gap-4 lg:grid-cols-2">
        {installCard}
        {pinCard}
      </div>
      {identifiersCard}
      {deviceCard}
      {supportSection}
      {usageSection}
      <ActivitySection id={e.id} />
      {dialogLayer}
    </div>
  );
}

const SUCCESS = {
  suspend: "eSIM suspended",
  reactivate: "eSIM reactivated",
  eol: "eSIM set to end of life",
  block: "Package blocked",
  unblock: "Package unblocked",
  delete: "Package deleted",
} as const;

function confirmProps(c: Confirm, iccid: string, name: string, t: T, pkgName: (n: string) => string) {
  if (!c) return { title: "", description: "", confirmLabel: "" };
  switch (c.kind) {
    case "suspend":
      return { title: t("Suspend {name}?", { name }), description: "Data stops at once. Running packages keep their data; nothing is charged while suspended.", confirmLabel: "Suspend eSIM", destructive: true };
    case "reactivate":
      return { title: t("Reactivate {name}?", { name }), description: "Data works again on its current packages.", confirmLabel: "Reactivate eSIM" };
    case "eol":
      return {
        title: t("Set {name} to end of life?", { name }),
        description: "The eSIM stops for good and its packages end. Usage so far stays charged.",
        warning: "Only the supplier can reverse this.",
        confirmLabel: "Set end of life",
        destructive: true,
        requireReason: true,
        typeToConfirm: { value: iccid, label: "Type the ICCID to confirm" },
      };
    case "block":
      return { title: t("Block {name}?", { name: pkgName(c.plan.name) }), description: "The package stops using data until an administrator or staff member unblocks it, even with credit.", confirmLabel: "Block package", destructive: true, requireReason: true };
    case "unblock":
      return { title: t("Unblock {name}?", { name: pkgName(c.plan.name) }), description: "It starts again, unless the owner's credit has run out.", confirmLabel: "Unblock package", requireReason: true };
    case "delete":
      return { title: t("Delete {name}?", { name: pkgName(c.plan.name) }), description: "The package ends now. Usage so far stays charged; nothing more is charged for it.", confirmLabel: "Delete package", destructive: true, requireReason: true, typeToConfirm: { value: "DELETE", label: "Type DELETE to confirm" } };
  }
}

function UsageSection({ id, iccid }: { id: string; iccid: string }) {
  const { me } = usePlatform();
  const { t, country } = useI18n();
  const [days, setDays] = useState(30);
  const [unit, setUnit] = useState<DataUnit>("MB");
  const period = useMemo(() => {
    const to = dateInZone(new Date());
    return { from: addDays(to, -(days - 1)), to };
  }, [days]);
  const { data } = useResource(() => esimsApi.getEsimUsage(id, period), [id, period.from, period.to]);
  const v = (b: number) => Math.round(toUnit(b, unit) * 100) / 100;
  const chart = usageSeries((data?.daily ?? []).map((d) => ({ label: formatAxisDate(d.date), value: v(d.bytes), estimated: d.estimated })));
  const cols: ExportColumn<{ date: string; bytes: number; estimated: boolean }>[] = [
    { header: t("Date"), value: (r) => r.date },
    { header: t("Data (MB)"), value: (r) => Math.round((r.bytes / 1048576) * 10) / 10 },
    { header: t("Status"), value: (r) => (r.estimated ? t("Estimated") : t("Final")) },
  ];
  const download = async (kind: "csv" | "pdf") => {
    if (!data || !me) return;
    const name = `usage-${iccid}-${period.from}-${period.to}`;
    try {
      if (kind === "csv") exportCsv(`${name}.csv`, cols, data.daily);
      else await exportPdf({ fileName: `${name}.pdf`, title: t("Usage for eSIM {iccid}", { iccid }), subtitle: t("{from} to {to} · estimated days are not final yet", { from: formatDate(period.from), to: formatDate(period.to) }), columns: cols, rows: data.daily, watermark: { fullName: me.fullName, username: me.username } });
      await logDownload("usage_report", `${iccid}:${kind}`);
      toast.success(kind === "csv" ? t("CSV downloaded") : t("PDF downloaded"));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const netColumns: Column<UsageByNetwork>[] = [
    { id: "country", header: "Country", cell: (n) => <span className="flex items-center gap-2">{countryFlag(n.iso2)} {country(n.iso2, n.country)}</span>, sortValue: (n) => n.country, hideable: false },
    { id: "network", header: "Network", cell: (n) => n.operator, sortValue: (n) => n.operator },
    { id: "data", header: "Data", align: "right", cell: (n) => formatBytes(n.bytes, unit), sortValue: (n) => n.bytes },
    {
      id: "amount",
      header: "Charged",
      align: "right",
      cell: (n) => (
        <span className="inline-flex items-center gap-2">
          {n.estimated ? <EstimatedChip className="h-5 text-[11px]" /> : null}
          {formatMoney(n.amount)}
        </span>
      ),
      sortValue: (n) => toNumber(n.amount),
    },
  ];
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-section font-semibold">{t("Usage")}</h2>
          <p className="text-small text-fg-2">{t("Per day, then by country and network.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label={t("Period")} className="glass-card inline-flex h-10 items-center gap-0.5 !rounded-full p-1">
            {[7, 30, 90].map((d) => (
              <button key={d} role="radio" aria-checked={days === d} onClick={() => setDays(d)} className={cn("h-8 rounded-full px-3 text-small font-medium", days === d ? "bg-surface-3 text-fg" : "text-fg-2 hover:text-fg")}>
                {t("{n} days", { n: d })}
              </button>
            ))}
          </div>
          <UnitSelect value={unit} onChange={setUnit} />
          <Button variant="secondary" size="sm" onClick={() => download("csv")} disabled={!data}>
            <FileDown strokeWidth={1.5} />
            CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => download("pdf")} disabled={!data}>
            <FileDown strokeWidth={1.5} />
            PDF
          </Button>
        </div>
      </div>
      <UsageAreaChart data={chart} unit={unit} title="Data per day" description={t("{unit}; dashed = estimated until the nightly report", { unit })} />
      <DataTable rows={data?.byNetwork} loading={!data} columns={netColumns} rowKey={(n) => `${n.iso2}-${n.operator}`} caption="Usage by country and network" empty={{ title: "No usage in this period", description: "Usage appears once the eSIM is used.", illustration: "signal" }} />
    </section>
  );
}

// the activity feed's sentences ("Italy 5 GB added", "Expected cost €12.00") in the interface language; anything else as written
const ACTIVITY_LINES: [RegExp, string][] = [
  [/^eSIM sold with (.+)$/, "eSIM sold with {name}"],
  [/^(.+) added$/, "{name} added"],
  [/^(.+) cancelled$/, "{name} cancelled"],
  [/^(.+) failed$/, "{name} failed"],
  [/^(.+) started$/, "{name} started"],
  [/^(.+) used up$/, "{name} used up"],
  [/^(.+) expired$/, "{name} expired"],
  [/^Install status: (.+)$/, "Install status: {name}"],
  [/^Expected cost (.+)$/, "Expected cost {name}"],
];
function activityLine(s: string, t: T, pkgName: (n: string) => string): string {
  if (t(s) !== s) return t(s);
  for (const [re, key] of ACTIVITY_LINES) {
    const m = re.exec(s);
    if (m) return t(key, { name: key.startsWith("Install") || key.startsWith("Expected") ? m[1]! : pkgName(m[1]!) });
  }
  return s;
}

function ActivitySection({ id }: { id: string }) {
  const { data } = useResource(() => esimsApi.getEsimActivity(id), [id]);
  const { t, name } = useI18n();
  const tone: Record<EsimActivity["kind"], string> = {
    order: "var(--primary)",
    plan: "var(--accent)",
    status: "var(--warning)",
    install: "var(--primary)",
    alert: "var(--danger)",
    credentials_viewed: "var(--neutral)",
  };
  return (
    <SectionCard title="Activity" description="Orders, package changes, status and install changes, PIN and PUK views.">
      {!data ? (
        <Skeleton className="h-40" />
      ) : !data.length ? (
        <p className="text-body text-fg-3">{t("Nothing yet.")}</p>
      ) : (
        <ol className="relative flex flex-col gap-5 border-l border-border pl-6">
          {data.slice(0, 20).map((a) => (
            <li key={a.id} className="relative">
              <span aria-hidden="true" className="absolute -left-[29px] top-1.5 size-2.5 rounded-full" style={{ background: tone[a.kind], boxShadow: `0 0 8px ${tone[a.kind]}` }} />
              <p className="text-body">{activityLine(a.title, t, name)}</p>
              <p className="text-small text-fg-3">
                {formatDateTime(a.at)}
                {a.actor ? ` · ${a.actor}` : ""}
                {a.detail ? ` · ${activityLine(a.detail, t, name)}` : ""}
              </p>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}
