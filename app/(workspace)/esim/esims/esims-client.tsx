"use client";

import { FitPage } from "@/components/platform/fit-page";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { FileDown, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/platform/data-table";
import { BulkAssignDialog, BulkStatusDialog, EsimBulkBar } from "@/components/platform/esim-bulk";
import { esimColumns } from "@/components/platform/esim-columns";
import { FilterSelect, ResellerSelect, SearchInput } from "@/components/platform/fields";
import { PageHeader } from "@/components/platform/primitives";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { logDownload } from "@/lib/api/audit";
import { catalogueApi } from "@/lib/api/catalogue";
import { esimsApi, type EsimFilters } from "@/lib/api/esims";
import { exportCsv } from "@/lib/exports";
import { currentPackage, esimDisplayName, type BulkAction } from "@/lib/platform/esim-rules";
import { esimStatus, installStatus, PLAN_STATE } from "@/lib/platform/status";
import type { InstallStatus, PlanState } from "@/lib/platform/status";
import type { Esim } from "@/lib/platform/types";
import { useI18n } from "@/lib/i18n";

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "SUSPENDED_ANY", label: "Suspended" },
  { value: "END_OF_LIFE", label: "End of life" },
  { value: "INACTIVE", label: "Inactive" },
] as const;
const INSTALL_OPTIONS: InstallStatus[] = ["not_installed", "downloaded", "installed", "enabled", "disabled", "unknown"];
const PLAN_STATE_OPTIONS: (PlanState | "blocked")[] = ["active", "pending_first_use", "stopped_no_credit", "blocked_by_admin", "expired"];
const PLAN_STATE_EXTRA: Record<string, string> = { blocked: "Stopped or blocked" };

/** eSIM list (spec 8.2). Resellers and assistants see only their own eSIMs. */
export function EsimsClient() {
  const router = useRouter();
  const { me, isTenant, rules } = usePermission();
  const params = useSearchParams();
  const { t, name } = useI18n();
  // ?planState= from a dashboard link
  const [f, setF] = useState<EsimFilters>(() => {
    const ps = params.get("planState") as EsimFilters["planState"];
    return ps && PLAN_STATE_OPTIONS.includes(ps) ? { planState: ps } : {};
  });
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  // a new filter starts a new selection ("all N matching the filters" means these filters)
  const set = (patch: Partial<EsimFilters>) => {
    setF((x) => ({ ...x, ...patch }));
    setSelected(new Set());
  };
  const { data, loading, error } = useResource(() => esimsApi.listEsims(f), [f]);
  const plans = useResource(() => catalogueApi.listPlansCatalogue(), ["catalogue"]);
  const rows = data?.data;

  const exportRows = async (list: Esim[], kind: string) => {
    if (!list.length) return;
    exportCsv<Esim>(
      `esims-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { header: "eSIM", value: (e) => esimDisplayName(e) },
        { header: "ICCID", value: (e) => e.iccid },
        { header: t("Label"), value: (e) => e.label ?? "" },
        { header: t("Status"), value: (e) => t(esimStatus(e.status, e.suspendedBy).label) },
        { header: t("Install status"), value: (e) => t(installStatus(e.installStatus, e.installStatusRaw).label) },
        { header: t("Current package"), value: (e) => { const p = currentPackage(e.plans); return p ? name(p.name) : ""; } },
        { header: t("Package state"), value: (e) => { const p = currentPackage(e.plans); return p ? t(PLAN_STATE[p.state].label) : ""; } },
        { header: t("Data used (MB)"), value: (e) => Math.round(e.usedBytes / 1048576) },
        { header: t("Data limit (MB)"), value: (e) => Math.round(e.limitBytes / 1048576) },
        { header: t("Expires"), value: (e) => e.expiresAt ?? "" },
        { header: t("Customer"), value: (e) => e.customerName ?? "" },
        ...(isTenant ? [{ header: t("Reseller"), value: (e: Esim) => e.resellerName ?? t("Direct") }] : []),
        { header: t("Last seen"), value: (e) => (e.lastSeen ? `${e.lastSeen.country} · ${e.lastSeen.operator}` : "") },
        { header: t("Last activity"), value: (e) => e.lastActivityAt ?? "" },
      ],
      list,
    );
    await logDownload(kind, "csv");
    toast.success(t("CSV downloaded"));
  };
  const exportList = () => exportRows(rows ?? [], "esim_list");
  const selectedRows = (rows ?? []).filter((e) => selected.has(e.id));
  const canBulk = rules.canManageEsims(me) || rules.canSell(me);

  return (
    <FitPage>
      <PageHeader
        title={isTenant ? "All eSIMs" : "My eSIMs"}
        description={isTenant ? "Every eSIM: direct sales and every reseller's." : "The eSIMs you've sold, their packages and data use."}
        actions={
          rules.canSell(me) ? (
            <Button asChild>
              <Link href="/esim/sell">
                <Plus strokeWidth={1.75} />
                {t("Sell eSIM")}
              </Link>
            </Button>
          ) : null
        }
      />
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        columns={esimColumns({ reseller: isTenant })}
        rowKey={(e) => e.id}
        onRowClick={(e) => router.push(`/esim/esims/${e.id}`)}
        pageSize={20}
        caption="eSIMs"
        selection={{
          selected,
          onChange: setSelected,
          label: (id) => {
            const e = rows?.find((x) => x.id === id);
            return e ? esimDisplayName(e) : "eSIM";
          },
          bar: ({ pageIds, allIds }) => (
            <EsimBulkBar
              count={selected.size}
              pageIds={pageIds}
              allIds={allIds}
              selected={selected}
              onSelect={setSelected}
              canManage={rules.canManageEsims(me)}
              canSell={rules.canSell(me)}
              onAction={(a) => (a === "export" ? exportRows(selectedRows, "esim_list_selected") : setBulk(a))}
            />
          ),
        }}
        toolbar={
          <>
            <SearchInput value={f.q ?? ""} onChange={(q) => set({ q })} placeholder="Name, ICCID, IMSI, phone or code" label="Search eSIMs" className="sm:w-80" />
            <FilterSelect label="Status" value={f.status ?? null} onChange={(status) => set({ status })} all="Any status" options={STATUS_OPTIONS.map((o) => ({ ...o }))} className="sm:w-40" />
            <FilterSelect label="Install status" value={f.installStatus ?? null} onChange={(installStatus) => set({ installStatus })} all="Any install status" options={INSTALL_OPTIONS.map((s) => ({ value: s, label: s === "unknown" ? "Other" : installStatus(s).label }))} className="sm:w-44" />
            <FilterSelect label="Package state" value={f.planState ?? null} onChange={(planState) => set({ planState })} all="Any package state" options={PLAN_STATE_OPTIONS.map((s) => ({ value: s, label: PLAN_STATE_EXTRA[s] ?? PLAN_STATE[s as PlanState].label }))} className="sm:w-44" />
            <FilterSelect
              label="Package template"
              value={f.planId ?? null}
              onChange={(planId) => set({ planId })}
              all="Any template"
              options={(plans.data ?? []).filter((p) => !p.resellerPlanId).map((p) => ({ value: p.planId, label: name(p.name) }))}
              className="sm:w-40"
            />
            {isTenant ? <ResellerSelect value={f.resellerId ?? null} onChange={(resellerId) => set({ resellerId })} className="sm:w-48" /> : null}
          </>
        }
        actions={
          <Button variant="secondary" size="sm" disabled={!rows?.length} onClick={exportList}>
            <FileDown strokeWidth={1.5} />
            CSV
          </Button>
        }
        empty={{ title: "No eSIMs match", description: "Try another search or filter.", illustration: "sim", action: rules.canSell(me) ? <Button asChild><Link href="/esim/sell">{t("Sell eSIM")}</Link></Button> : undefined }}
      />
      {canBulk ? (
        <>
          <BulkStatusDialog action={bulk === "suspend" || bulk === "reactivate" ? bulk : null} esims={selectedRows} onOpenChange={(o) => !o && setBulk(null)} />
          <BulkAssignDialog open={bulk === "assign"} esims={selectedRows} onOpenChange={(o) => !o && setBulk(null)} />
        </>
      ) : null}
    </FitPage>
  );
}
