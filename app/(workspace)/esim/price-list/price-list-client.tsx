"use client";

import { SPONSORS, type SponsorId } from "@/lib/platform/sponsors";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowRight, ArrowUp, FileDown, FileUp, RefreshCw, Send, Sheet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FilterSelect, SearchInput } from "@/components/platform/fields";
import { FitPage } from "@/components/platform/fit-page";
import { ImportPriceListDialog, SendPriceListDialog, SimulateSheet, type SimulateTarget } from "@/components/platform/price-list-dialogs";
import { PriceListTable } from "@/components/platform/price-list-table";
import { EmptyState, PageHeader } from "@/components/platform/primitives";
import { usePlatform } from "@/contexts/platform-context";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { logDownload } from "@/lib/api/audit";
import { catalogueApi } from "@/lib/api/catalogue";
import { errorMessage } from "@/lib/api/errors";
import { peopleApi } from "@/lib/api/people";
import { formatDate, formatDateTime } from "@/lib/platform/dates";
import { useI18n } from "@/lib/i18n";
import { formatPerGb } from "@/lib/platform/money";
import { filterPriceRows, formatPercent, groupByCountry, type Sort } from "@/lib/platform/price-list";
import type { PriceList } from "@/lib/platform/types";
import { exportPriceList } from "@/lib/price-list-export";
import { HistoryTab } from "./price-tabs";

/**
 * Price list (spec 8.13, 8.32). Admin/staff: per country and network, supplier
 * cost → markup → discount → price → profit and margin, for retail (direct
 * sales) or one reseller; a simulator per row; send a reseller their list;
 * the supplier price history. Resellers and assistants: their own prices.
 */
export function PriceListClient() {
  const { t, relative } = useI18n();
  const { me } = usePlatform();
  const { isTenant, rules } = usePermission();
  const params = useSearchParams();
  const [tab, setTab] = useState(() => (params.get("tab") === "history" ? "history" : "prices"));
  const [historyVersion, setHistoryVersion] = useState<number | null>(null);
  const [resellerId, setResellerId] = useState<string | null>(null);
  // network prices belong to a sponsor: all sponsors (a row per network and sponsor) or one
  const [sponsor, setSponsor] = useState<SponsorId | null>(null);
  const { data, loading, error } = useResource(() => catalogueApi.getCurrentPriceList({ resellerId, sponsor }), [resellerId, sponsor]);
  const { run, pending } = useAction();
  const [importing, setImporting] = useState(false);
  const canUpdate = rules.canSyncPriceList(me);

  const openHistory = (version: number | null) => {
    setHistoryVersion(version);
    setTab("history");
  };

  const prices = <PricesTab list={data} loading={loading} error={error} isTenant={isTenant} resellerId={resellerId} sponsor={sponsor} onSponsor={setSponsor} onOpenHistory={openHistory} />;

  return (
    <FitPage>
      <PageHeader
        title="Price list"
        description={
          isTenant
            ? "From supplier price to what each buyer pays: markup, discount, price, profit and margin per network."
            : "Your price per network. You pay per MB used, at the price of the network the phone is on."
        }
        actions={
          <>
            {data ? (
              <span className="text-small text-fg-3" title={formatDateTime(data.syncedAt)}>
                {t(data.updateMethod === "csv_import" ? "Updated {when} · version {n}" : "Synced {when} · version {n}", { when: relative(data.syncedAt, new Date()), n: data.version })}
              </span>
            ) : null}
            {canUpdate && data ? (
              data.updateMethod === "csv_import" ? (
                <Button variant="secondary" onClick={() => setImporting(true)}>
                  <FileUp strokeWidth={1.5} />
                  Import price list (CSV)
                </Button>
              ) : (
                <Button variant="secondary" disabled={pending} onClick={() => run(() => catalogueApi.syncPriceList(), { success: t("Price list synced"), description: t("No prices changed.") })}>
                  <RefreshCw strokeWidth={1.5} />
                  Sync now
                </Button>
              )
            ) : null}
          </>
        }
      />
      {isTenant ? (
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="prices">Prices</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
            {tab === "prices" ? <PriceForSelect value={resellerId} onChange={setResellerId} /> : null}
          </div>
          <div className="mt-4 flex min-h-0 flex-1 flex-col">{tab === "prices" ? prices : <HistoryTab key={historyVersion ?? "latest"} initialVersion={historyVersion} />}</div>
        </Tabs>
      ) : (
        prices
      )}
      {canUpdate ? <ImportPriceListDialog open={importing} onOpenChange={setImporting} defaultFile={data?.importDefaultFile ?? null} /> : null}
    </FitPage>
  );
}

function PricesTab({
  list,
  loading,
  error,
  isTenant,
  resellerId,
  sponsor,
  onSponsor,
  onOpenHistory,
}: {
  sponsor: SponsorId | null;
  onSponsor: (s: SponsorId | null) => void;
  list: PriceList | undefined;
  loading: boolean;
  error: unknown;
  isTenant: boolean;
  resellerId: string | null;
  onOpenHistory: (version: number | null) => void;
}) {
  const { me } = usePlatform();
  const [q, setQ] = useState("");
  const [zone, setZone] = useState<string | null>(null);
  const [tech, setTech] = useState<"5g" | "4g" | null>(null);
  const [sort, setSort] = useState<Sort>({ key: "country", desc: false });
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  // countries a search opened that the user closed again (until the search changes)
  const [closed, setClosed] = useState<{ q: string; set: Set<string> }>({ q: "", set: new Set() });
  const [simulate, setSimulate] = useState<SimulateTarget | null>(null);
  const [sending, setSending] = useState(false);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const { t } = useI18n();

  const zones = useMemo(() => [...new Set((list?.rows ?? []).flatMap((r) => r.zones))].sort(), [list]);
  const filtered = useMemo(() => (list ? filterPriceRows(list.rows, { q, zone, tech }) : null), [list, q, zone, tech]);
  const groups = useMemo(() => (filtered ? groupByCountry(filtered.rows, sort) : undefined), [filtered, sort]);
  // open: opened by hand, or by the search (unless closed again during this search)
  const closedNow = closed.q === q ? closed.set : null;
  const isOpen = useCallback((iso2: string) => !closedNow?.has(iso2) && (opened.has(iso2) || (filtered?.open.has(iso2) ?? false)), [opened, closedNow, filtered]);
  const toggle = useCallback(
    (iso2: string) => {
      const close = isOpen(iso2);
      setOpened((cur) => {
        const n = new Set(cur);
        if (close) n.delete(iso2);
        else n.add(iso2);
        return n;
      });
      setClosed((cur) => {
        const n = new Set(cur.q === q ? cur.set : []);
        if (close) n.add(iso2);
        else n.delete(iso2);
        return { q, set: n };
      });
    },
    [isOpen, q],
  );

  const forName = list?.priceFor?.kind === "reseller" ? list.priceFor.name : list?.priceFor ? t("Retail (direct sales)") : null;

  const doExport = async (format: "xlsx" | "pdf") => {
    if (!me || !list || !filtered) return;
    setExporting(format);
    try {
      await exportPriceList({ format, list, rows: filtered.rows, audience: isTenant ? "internal" : "reseller", forName, watermark: { fullName: me.fullName, username: me.username } });
      await logDownload("price_list", format);
      toast.success(t(format === "xlsx" ? "Excel file downloaded" : "PDF downloaded"));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  const countries = groups?.length ?? 0;
  const networks = filtered?.rows.length ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <SummaryStrip list={list} isTenant={isTenant} forName={forName} onOpenHistory={onOpenHistory} />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="Search country, network, MCC-MNC" />
          <FilterSelect label="Sponsor" value={sponsor} onChange={onSponsor} all="All sponsors" options={SPONSORS.map((x) => ({ value: x.id, label: x.demoPrices ? `${x.id} ${t("(demo prices)")}` : x.id }))} className="sm:w-44" />
          <FilterSelect label="Zone" value={zone} onChange={setZone} all="All zones" options={zones.map((z) => ({ value: z, label: z }))} className="sm:w-40" />
          <FilterSelect label="Technology" value={tech} onChange={setTech} all="Any technology" options={[{ value: "5g", label: "5G" }, { value: "4g", label: "4G" }]} className="sm:w-44" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isTenant ? (
            <Button size="sm" disabled={!list} onClick={() => setSending(true)}>
              <Send strokeWidth={1.5} />
              Send price list
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" disabled={!list || !!exporting} onClick={() => doExport("xlsx")} aria-label="Download this view as Excel">
            <Sheet strokeWidth={1.5} />
            Excel
          </Button>
          <Button variant="secondary" size="sm" disabled={!list || !!exporting} onClick={() => doExport("pdf")} aria-label="Download this view as PDF">
            <FileDown strokeWidth={1.5} />
            PDF
          </Button>
        </div>
      </div>

      <PriceListTable
        groups={groups}
        list={list}
        chain={isTenant}
        isOpen={isOpen}
        onToggle={toggle}
        sort={sort}
        onSort={setSort}
        loading={loading}
        error={error}
        onSimulate={
          isTenant
            ? (iso2, networkId) => {
                const g = groups?.find((x) => x.iso2 === iso2);
                const row = networkId ? g?.rows.find((r) => r.id === networkId) : undefined;
                setSimulate({ iso2, country: g?.country ?? iso2, networkId: row?.networkId ?? networkId, network: row?.operator ?? null, resellerId, forName: forName ?? "", sponsor: row?.sponsor ?? sponsor ?? "SP05" });
              }
            : undefined
        }
        empty={<EmptyState illustration="globe" title="No networks match" description="Try another search or filter." />}
      />

      <p className="-mt-1 text-small text-fg-3">
        {list ? (
          <>
            {t(countries === 1 ? "{n} country" : "{n} countries", { n: countries })} · {t("{n} networks", { n: networks })} · {t("price per GB, hover a price for the price per MB.")}{" "}
            {isTenant
              ? t("Price = supplier × (1 + markup) × (1 − discount); a template-specific discount can lower a reseller's price on packages from that template.")
              : t("Unavailable networks have no price and can't be used.")}
          </>
        ) : (
          " "
        )}
      </p>

      {isTenant ? (
        <>
          <SimulateSheet target={simulate} onClose={() => setSimulate(null)} />
          <SendPriceListDialog open={sending} onOpenChange={setSending} initialResellerId={resellerId} />
        </>
      ) : null}
    </div>
  );
}

/** Admin/staff: whose prices the list shows, retail (direct sales) or one reseller. */
function PriceForSelect({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const resellers = useResource(() => peopleApi.listResellerOptions(), ["reseller-options"]);
  const { t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-small font-medium text-fg-2">
      {t("Price for")}
      <FilterSelect
        label="Price for"
        value={value}
        onChange={onChange}
        all="Retail (direct sales)"
        className="sm:w-60"
        options={(resellers.data ?? []).map((r) => ({ value: r.id, label: r.status === "active" ? r.name : `${r.name} (${t("suspended")})` }))}
      />
    </label>
  );
}

/** Countries priced, averages for the selected "Price for", and the latest supplier price update. */
function SummaryStrip({ list, isTenant, forName, onOpenHistory }: { list: PriceList | undefined; isTenant: boolean; forName: string | null; onOpenHistory: (v: number | null) => void }) {
  const { t } = useI18n();
  if (!list) return <Skeleton className="h-[68px] shrink-0" />;
  const s = list.summary;
  const u = list.latestUpdate;
  const update = (
    <Stat label="Latest price update" sub={u ? <>{formatDate(u.effectiveFrom)} · <UpDown rises={u.rises} falls={u.falls} /></> : t("No changes yet")}>
      {t("Version {n}", { n: u?.version ?? list.version })}
    </Stat>
  );
  return (
    <div className={`grid shrink-0 gap-2 ${isTenant ? "grid-cols-2 md:grid-cols-5" : "grid-cols-2"}`} data-testid="price-summary">
      <Stat label="Countries priced" sub={t("{n} networks with a price", { n: s.networksPriced })}>
        {s.countriesPriced}
      </Stat>
      {isTenant ? (
        <>
          <Stat label="Average supplier price" sub={t("per GB, across networks")}>
            {s.avgCostPerGb === null ? "—" : formatPerGb(s.avgCostPerGb / 1024)}
          </Stat>
          <Stat label="Average markup" sub={forName ?? ""}>
            {formatPercent(s.avgMarkupPercent)}
          </Stat>
          <Stat label="Average margin" sub={t("profit ÷ price, after discount")}>
            {formatPercent(s.avgMarginPercent)}
          </Stat>
          <button
            type="button"
            onClick={() => onOpenHistory(u?.version ?? null)}
            className="group rounded-card text-left outline-none focus-visible:outline-2 focus-visible:outline-primary"
            aria-label={u ? t("Latest price update: version {n}, {up} up and {down} down. Open in History", { n: u.version, up: u.rises, down: u.falls }) : t("Open price history")}
          >
            <Stat
              label="Latest price update"
              interactive
              sub={u ? <>{formatDate(u.effectiveFrom)} · <UpDown rises={u.rises} falls={u.falls} /></> : t("No changes yet")}
              action={<ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />}
            >
              {t("Version {n}", { n: u?.version ?? list.version })}
            </Stat>
          </button>
        </>
      ) : (
        update
      )}
    </div>
  );
}

function UpDown({ rises, falls }: { rises: number; falls: number }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={t("{up} up, {down} down", { up: rises, down: falls })}>
      <span className="inline-flex items-center gap-0.5">
        <ArrowUp className="size-3 text-danger" strokeWidth={2} aria-hidden="true" />
        {rises}
      </span>
      <span className="inline-flex items-center gap-0.5">
        <ArrowDown className="size-3 text-accent" strokeWidth={2} aria-hidden="true" />
        {falls}
      </span>
    </span>
  );
}

function Stat({ label, sub, children, action, interactive }: { label: string; sub: ReactNode; children: ReactNode; action?: ReactNode; interactive?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={`glass-card flex h-full flex-col gap-0.5 !rounded-[14px] px-4 py-2.5 ${interactive ? "transition-colors group-hover:border-border-strong" : ""}`}>
      <span className="flex items-center justify-between gap-2 whitespace-nowrap text-small text-fg-2">
        <span className="min-w-0 truncate">{t(label)}</span>
        {action ? <span className="inline-flex shrink-0 items-center text-primary" aria-hidden="true">{action}</span> : null}
      </span>
      <span className="truncate text-section font-semibold tabular">{children}</span>
      <span className="truncate text-small text-fg-3">{sub}</span>
    </div>
  );
}
