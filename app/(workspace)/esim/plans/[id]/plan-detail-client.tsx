"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, Copy, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/platform/confirm-dialog";
import { FitPage } from "@/components/platform/fit-page";
import { FIT_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { CopyButton, DemoZoneChip, SearchInput } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { NetworkBadges } from "@/components/platform/network-badges";
import { EmptyState } from "@/components/platform/primitives";
import { PricingSimulator } from "@/components/platform/pricing-simulator";
import { StatusChip } from "@/components/platform/status-chip";
import { TemplateOverview } from "@/components/platform/template-overview";
import { TemplateWizard } from "@/components/platform/template-wizard";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { errorMessage } from "@/lib/api/errors";
import { countryFlag } from "@/lib/platform/coverage";
import { formatDate } from "@/lib/platform/dates";
import { formatMoney, formatPerGb, formatPerMb } from "@/lib/platform/money";
import type { StatusTone } from "@/lib/platform/status";
import { GB_BYTES, recurringShort, statusChange, TEMPLATE_STATUS_LABEL, type TemplateStatus } from "@/lib/platform/template-form";
import type { PlanDetail, PriceRange, TemplatePackage, ZoneNetworkPrice } from "@/lib/platform/types";
import { formatBytes, formatPlanData } from "@/lib/platform/units";
import { useI18n, type T } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Tab = "overview" | "coverage" | "pricing" | "packages" | "settings";
const TABS: Tab[] = ["overview", "coverage", "pricing", "packages", "settings"];

const STATUS_TONE: Record<TemplateStatus, StatusTone> = { draft: "neutral", available: "positive", retired: "warning" };
const STATUSES: TemplateStatus[] = ["draft", "available", "retired"];

/**
 * Package template detail (spec 8.10): header with the Status control,
 * Overview (cards edited in place), Coverage, Pricing, Packages, Settings.
 * Resellers and assistants reach it from My package templates and see it in
 * their own prices, without supplier cost, IDs or settings. No action menus.
 */
export function PlanDetailClient({ id }: { id: string }) {
  const { t: tt } = useI18n();
  const { me, rules } = usePermission();
  const fit = useMediaQuery(FIT_QUERY);
  const { data: t, error } = useResource(() => catalogueApi.getPlan(id), [id]);
  // ?tab=settings opens a tab directly
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState<Tab>(() => (TABS.includes(asked as Tab) ? (asked as Tab) : "overview"));
  const [similar, setSimilar] = useState(false);
  const tenant = t?.viewer === "tenant";
  const canEdit = tenant && rules.canEditPlans(me);
  const back = me && (me.role === "reseller" || me.role === "assistant") ? { href: "/esim/my-plans", label: "My package templates" } : { href: "/esim/plans", label: "Package templates" };

  if (error)
    return (
      <EmptyState
        illustration="sim"
        title="Package template not found"
        description={errorMessage(error)}
        action={
          <Button asChild variant="secondary">
            <Link href={back.href}>{tt(back.label === "Package templates" ? "Back to package templates" : "Back to my package templates")}</Link>
          </Button>
        }
      />
    );

  const tabs: { id: Tab; label: string }[] = t
    ? [
        { id: "overview", label: "Overview" },
        { id: "coverage", label: "Coverage" },
        { id: "pricing", label: "Pricing" },
        { id: "packages", label: tt("Packages ({n})", { n: t.activePackages || t.packages.counts.active + t.packages.counts.renewing + t.packages.counts.stopped }) },
        ...(tenant ? [{ id: "settings" as const, label: "Settings" }] : []),
      ]
    : [];

  return (
    <FitPage>
      <Button asChild variant="ghost" size="sm" className="-ml-2 self-start">
        <Link href={back.href}>
          <ArrowLeft strokeWidth={1.5} />
          {tt(back.label)}
        </Link>
      </Button>
      {!t ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <>
          <Header t={t} canEdit={canEdit} tenant={tenant} onSimilar={() => setSimilar(true)} />
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList className="max-w-full overflow-x-auto">
              {tabs.map((x) => (
                <TabsTrigger key={x.id} value={x.id}>
                  {x.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className={cn(fit && "min-h-0 flex-1 overflow-y-auto")} data-testid="template-tab-panel">
            {tab === "overview" ? (
              <TemplateOverview t={t} canEdit={canEdit} />
            ) : tab === "coverage" ? (
              <Coverage t={t} />
            ) : tab === "pricing" ? (
              <Pricing t={t} />
            ) : tab === "packages" ? (
              <Packages t={t} />
            ) : tenant ? (
              <SettingsTab t={t} canEdit={canEdit} />
            ) : (
              <TemplateOverview t={t} canEdit={canEdit} />
            )}
          </div>
          {tenant ? <TemplateWizard open={similar} onOpenChange={setSimilar} initial={t} /> : null}
        </>
      )}
    </FitPage>
  );
}

function Header({ t, canEdit, tenant, onSimilar }: { t: PlanDetail; canEdit: boolean; tenant: boolean; onSimilar: () => void }) {
  const sync = useResource(() => catalogueApi.getTemplateSettings(), ["template-settings"], tenant);
  const { run, pending } = useAction();
  const { t: tt, name, relative } = useI18n();
  const chip = "inline-flex h-6 items-center rounded-full border border-border px-2.5 text-small text-fg-2";
  return (
    <header className="flex flex-col gap-3" data-testid="template-header">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-title font-semibold">{name(t.name)}</h1>
          {tenant && t.ocsId ? (
            <p className="flex items-center gap-1.5 text-small text-fg-3">
              {tt("Supplier template ID")} <span className="font-mono text-fg-2">{t.ocsId}</span>
              <CopyButton value={t.ocsId} label="Copy supplier template ID" />
            </p>
          ) : null}
        </div>
        {tenant ? (
          <div className="flex flex-wrap items-center gap-2">
            {sync.data ? <span className="text-small text-fg-3">{tt("Synced from OCS {when}", { when: relative(sync.data.syncedAt, new Date()) })}</span> : null}
            {canEdit ? (
              <>
                <Button variant="secondary" disabled={pending} onClick={() => run(() => catalogueApi.syncTemplates(), { success: (r) => (r.created || r.updated ? tt("Synced: {created} new, {updated} changed", { created: r.created, updated: r.updated }) : tt("Synced from OCS: no changes")) })}>
                  <RefreshCw strokeWidth={1.75} className={cn(pending && "animate-spin")} />
                  Sync from OCS
                </Button>
                <Button variant="secondary" onClick={onSimilar}>
                  <Copy strokeWidth={1.5} />
                  Create similar
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-label={tt("Template at a glance")}>
        <StatusChip status={{ label: TEMPLATE_STATUS_LABEL[t.status], tone: STATUS_TONE[t.status] }} />
        <span className={chip}>{t.recurring ? recurringShort(t.recurring) : tt("Not recurring")}</span>
        <span className={chip}>{tt(t.hotspot ? "Hotspot allowed" : "Hotspot blocked")}</span>
        <span className={chip}>{tt(t.throttling ? "Throttling on" : "Throttling off")}</span>
        <span className={chip}>{t.sponsor}</span>
        {tenant ? (
          <Link href={`/esim/zones/${t.zoneId}`} className={cn(chip, "hover:border-border-strong hover:text-fg")}>
            {tt("Zone: {name}", { name: t.zoneName })}
          </Link>
        ) : (
          <span className={chip}>{tt("Zone: {name}", { name: t.zoneName })}</span>
        )}
        {t.demoZone ? <DemoZoneChip /> : null}
        <span className={chip}>
          {formatPlanData(t.dataBytes)} · {tt(t.validityDays === 1 ? "{n} day" : "{n} days", { n: t.validityDays })}
        </span>
        {canEdit ? <StatusControl t={t} /> : null}
      </div>
    </header>
  );
}

const MAKE_TITLE: Record<TemplateStatus, string> = { draft: "Make {name} Draft?", available: "Make {name} Available?", retired: "Make {name} Retired?" };
const MAKE_LABEL: Record<TemplateStatus, string> = { draft: "Make Draft", available: "Make Available", retired: "Make Retired" };
const NOW_STATUS: Record<TemplateStatus, string> = { draft: "{name} is now Draft", available: "{name} is now Available", retired: "{name} is now Retired" };

/** Draft / Available / Retired, with a confirmation explaining the effect. Nothing is ever deleted. */
function StatusControl({ t }: { t: PlanDetail }) {
  const [to, setTo] = useState<TemplateStatus | null>(null);
  const { run } = useAction();
  const { t: tt, name } = useI18n();
  const change = to ? statusChange(t.status, to, t.packagesEver) : null;
  return (
    <div className="flex items-center gap-2 sm:ml-auto">
      <span className="text-small text-fg-3">{tt("Status")}</span>
      <div role="radiogroup" aria-label={tt("Template status")} className="inline-flex rounded-full border border-border p-0.5">
        {STATUSES.map((s) => {
          const ch = statusChange(t.status, s, t.packagesEver);
          const current = s === t.status;
          const btn = (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={current}
              aria-disabled={!current && !ch.allowed}
              onClick={() => (!current && ch.allowed ? setTo(s) : undefined)}
              className={cn(
                "rounded-full px-3 py-1 text-small transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                current ? "bg-surface-3 font-medium text-fg shadow-[inset_0_1px_0_var(--highlight),0_0_0_1px_var(--border)]" : ch.allowed ? "text-fg-2 hover:text-fg" : "cursor-not-allowed text-fg-3 opacity-60",
              )}
            >
              {tt(TEMPLATE_STATUS_LABEL[s])}
            </button>
          );
          return !current && !ch.allowed ? (
            <Tooltip key={s} content={ch.reason}>
              {btn}
            </Tooltip>
          ) : (
            btn
          );
        })}
      </div>
      <ConfirmDialog
        open={!!to}
        onOpenChange={(o) => (!o ? setTo(null) : undefined)}
        title={to ? tt(MAKE_TITLE[to], { name: name(t.name) }) : ""}
        description={change?.allowed ? change.effect : ""}
        confirmLabel={to ? MAKE_LABEL[to] : "Confirm"}
        onConfirm={async () => {
          if (to) await run(() => catalogueApi.setPlanStatus(t.id, to), { success: tt(NOW_STATUS[to], { name: name(t.name) }) });
        }}
      />
    </div>
  );
}

/** Countries → networks, grouped by country, with TADIG and MCC-MNC. */
function Coverage({ t }: { t: PlanDetail }) {
  const { t: tt, country } = useI18n();
  const tenant = t.viewer === "tenant";
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set(t.countries.length === 1 ? t.countries : ["IT"]));
  const groups = useMemo(() => {
    const by = new Map<string, ZoneNetworkPrice[]>();
    for (const n of t.networks) if (n.iso2 !== "--") by.set(n.iso2, [...(by.get(n.iso2) ?? []), n]);
    const needle = q.trim().toLowerCase();
    return [...by.entries()]
      .map(([iso2, nets]) => ({ iso2, country: nets[0]!.country, nets }))
      .filter((g) => !needle || g.country.toLowerCase().includes(needle) || g.nets.some((n) => n.operator.toLowerCase().includes(needle) || n.tadigs.some((x) => x.toLowerCase().includes(needle)) || n.mccMnc.includes(needle)))
      .sort((a, b) => a.country.localeCompare(b.country));
  }, [t.networks, q]);
  return (
    <GlassCard className="!p-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Country, operator, TADIG or MCC-MNC" />
        <span className="text-small text-fg-3">
          {tt("{n} countries", { n: groups.length })} · {tt("{n} networks", { n: t.networks.length })}
          {t.unpriced ? ` · ${tt("{n} without a price", { n: t.unpriced })}` : ""}
        </span>
        {tenant ? (
          <Link href={`/esim/zones/${t.zoneId}`} className="ml-auto text-small text-fg-2 underline-offset-4 hover:underline">
            {tt("Zone {name}: the full list is also on the zone page", { name: t.zoneName })}
          </Link>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-body" aria-label={tt("Countries and networks")}>
          <thead className="text-left text-small text-fg-3">
            <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
              <th>{tt("Country / network")}</th>
              <th>{tt("Technology")}</th>
              <th>TADIG</th>
              <th>MCC-MNC</th>
              <th className="text-right">{tt(tenant ? "Supplier €/MB" : "Your price per GB")}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const isOpen = open.has(g.iso2) || !!q.trim();
              return [
                <tr key={g.iso2} className="border-t border-border bg-surface-2/40">
                  <td colSpan={5} className="px-3 py-2">
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen((s) => (s.has(g.iso2) ? new Set([...s].filter((x) => x !== g.iso2)) : new Set(s).add(g.iso2)))} className="flex items-center gap-2 font-medium">
                      <ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} strokeWidth={1.75} />
                      {countryFlag(g.iso2)} {country(g.iso2, g.country)}
                      <span className="font-normal text-fg-3">
                        · {tt(g.nets.length === 1 ? "{n} network" : "{n} networks", { n: g.nets.length })}
                      </span>
                    </button>
                  </td>
                </tr>,
                ...(isOpen
                  ? g.nets.map((n) => {
                      const price = tenant ? n.costPerMb : n.pricePerMb;
                      return (
                        <tr key={n.id} className="border-t border-border/50 [&>td]:px-3 [&>td]:py-1.5">
                          <td className="pl-10">{n.operator}</td>
                          <td>
                            <NetworkBadges lte={n.lte} fiveG={n.nr} volte={n.volte} />
                          </td>
                          <td className="font-mono text-small">{n.tadigs.join(", ")}</td>
                          <td className="font-mono text-small">{n.mccMnc}</td>
                          <td className="text-right tabular">{price === null || price === undefined ? <span className="text-warning">{tt("No price")}</span> : tenant ? formatPerMb(price) : formatPerGb(price)}</td>
                        </tr>
                      );
                    })
                  : []),
              ];
            })}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}

const gbRange = (r: PriceRange | null) => (r ? `${formatPerGb(r.min)}–${formatPerGb(r.max)}` : "—");

/** Tenant: supplier cost per network and each reseller's price, plus the simulator. Resellers: their own price per network. */
function Pricing({ t }: { t: PlanDetail }) {
  const { t: tt, name, country } = useI18n();
  const tenant = t.viewer === "tenant";
  const examples = t.networks[0]?.examples.map((e) => e.resellerName) ?? [];
  const priced = t.networks.filter((n) => (tenant ? n.costPerMb : n.pricePerMb) !== null);
  return (
    <div className={cn("grid gap-4", tenant && "xl:grid-cols-[1fr_420px]")}>
      <div className="flex flex-col gap-4">
        <GlassCard>
          <h2 className="mb-2 text-body font-semibold">{tt(tenant ? "Price per GB, by buyer" : "Your price")}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-body" data-testid="template-reseller-prices">
              <thead className="text-left text-small text-fg-3">
                <tr className="[&>th]:py-1.5 [&>th]:font-medium">
                  <th>{tt("Buyer")}</th>
                  <th className="text-right">{tt("Price per GB")}</th>
                  {tenant ? <th className="text-right">{tt("May sell it")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {tenant ? (
                  <>
                    <tr className="border-t border-border/60 [&>td]:py-1.5">
                      <td className="text-fg-3">{tt("Supplier cost")}</td>
                      <td className="text-right tabular">{gbRange(t.costPerMb)}</td>
                      <td />
                      <td />
                    </tr>
                    <tr className="border-t border-border/60 [&>td]:py-1.5">
                      <td>{tt("Retail (direct sales)")}</td>
                      <td className="text-right tabular">{gbRange(t.retail)}</td>
                      <td />
                      <td className="text-right">{tt("Yes")}</td>
                    </tr>
                  </>
                ) : null}
                {t.resellerPrices.map((r) => (
                  <tr key={r.resellerId} className="border-t border-border/60 [&>td]:py-1.5">
                    <td>
                      {r.name}
                      {r.status !== "active" ? <span className="text-fg-3"> ({tt("suspended")})</span> : null}
                    </td>
                    <td className="text-right tabular">{gbRange(r.perMb)}</td>
                    {tenant ? <td className={cn("text-right", !r.allowed && "text-fg-3")}>{tt(r.allowed ? "Yes" : "No")}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
        <GlassCard className="!p-0">
          <h2 className="px-4 pt-4 text-body font-semibold">{tt("Per network")}</h2>
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-body">
              <thead className="sticky top-0 bg-[var(--surface-1)] text-left text-small text-fg-3">
                <tr className="[&>th]:px-4 [&>th]:py-2 [&>th]:font-medium">
                  <th>{tt("Country")}</th>
                  <th>{tt("Network")}</th>
                  <th className="text-right">{tt(tenant ? "Supplier €/GB" : "Your €/GB")}</th>
                  {examples.map((e) => (
                    <th key={e} className="text-right">
                      {e} €/GB
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {priced.map((n) => (
                  <tr key={n.id} className="border-t border-border/50 [&>td]:px-4 [&>td]:py-1.5">
                    <td>
                      {countryFlag(n.iso2)} {country(n.iso2, n.country)}
                    </td>
                    <td>{n.operator}</td>
                    <td className="text-right tabular">{formatPerGb(tenant ? n.costPerMb : n.pricePerMb)}</td>
                    {n.examples.map((x) => (
                      <td key={x.resellerName} className="text-right tabular">
                        {formatPerGb(x.pricePerMb)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      </div>
      {tenant ? (
        <GlassCard>
          <h2 className="mb-3 text-body font-semibold">{tt("Simulator: {name}", { name: name(t.name) })}</h2>
          <PricingSimulator stacked initial={{ iso2: t.countries.includes("IT") ? "IT" : t.countries[0], planId: t.id, sponsor: t.sponsor, gb: Number((t.dataBytes / GB_BYTES).toFixed(2)) }} />
        </GlassCard>
      ) : null}
    </div>
  );
}

const STATE_LABEL: Record<TemplatePackage["state"], string> = { active: "Active", renewing: "Renewing", stopped: "Stopped: no credit", ended: "Ended" };
const STATE_PACKAGES: Record<TemplatePackage["state"], string> = { active: "Active packages", renewing: "Renewing packages", stopped: "Stopped packages (no credit)", ended: "Ended packages" };
const STATE_EMPTY: Record<TemplatePackage["state"], string> = { active: "No active packages", renewing: "No renewing packages", stopped: "No stopped packages", ended: "No ended packages" };

/** "Month 2 of 6" from the API, in the interface language. */
function seriesLabel(label: string, tt: T): string {
  const m = /^(Month|Week|Day) (\d+)(?: of (\d+))?$/.exec(label);
  if (!m) return label;
  return m[3] ? tt(`${m[1]} {i} of {n}`, { i: m[2]!, n: m[3] }) : tt(`${m[1]} {i}`, { i: m[2]! });
}

function Packages({ t }: { t: PlanDetail }) {
  const { t: tt } = useI18n();
  const tenant = t.viewer === "tenant";
  const [state, setState] = useState<TemplatePackage["state"]>(() => (["active", "renewing", "stopped", "ended"] as const).find((st) => t.packages.counts[st] > 0) ?? "active");
  const rows = t.packages.rows.filter((r) => r.state === state);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {(Object.keys(STATE_LABEL) as TemplatePackage["state"][]).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setState(st)}
            aria-pressed={state === st}
            className={cn("glass-card flex flex-col items-start gap-0.5 !p-3 text-left transition-colors", state === st && "ring-1 ring-[var(--primary)]")}
          >
            <span className="text-small text-fg-3">{tt(STATE_LABEL[st])}</span>
            <span className="text-section font-semibold tabular">{t.packages.counts[st]}</span>
          </button>
        ))}
        {tenant && t.packages.revenue !== null ? (
          <>
            <div className="glass-card !p-3">
              <p className="text-small text-fg-3">{tt("Revenue")}</p>
              <p className="text-section font-semibold tabular">{formatMoney(t.packages.revenue)}</p>
            </div>
            <div className="glass-card !p-3">
              <p className="text-small text-fg-3">{tt("Profit")}</p>
              <p className="text-section font-semibold tabular">{formatMoney(t.packages.profit!)}</p>
            </div>
          </>
        ) : null}
      </div>
      <GlassCard className="!p-0">
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-body" aria-label={tt(STATE_PACKAGES[state])}>
              <thead className="text-left text-small text-fg-3">
                <tr className="[&>th]:px-4 [&>th]:py-2 [&>th]:font-medium">
                  <th>eSIM</th>
                  {tenant ? <th>{tt("Reseller")}</th> : null}
                  <th>{tt("Series")}</th>
                  <th>{tt("Started")}</th>
                  <th>{tt("Ends")}</th>
                  <th className="text-right">{tt("Used")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border/50 [&>td]:px-4 [&>td]:py-1.5">
                    <td className="font-mono text-small">
                      <Link className="hover:underline" href={`/esim/esims/${r.esimId}`}>
                        {r.iccid}
                      </Link>
                    </td>
                    {tenant ? <td>{r.resellerName ?? tt("Direct sale")}</td> : null}
                    <td>{r.renewalLabel ? seriesLabel(r.renewalLabel, tt) : "—"}</td>
                    <td>{r.startedAt ? formatDate(r.startedAt) : tt("Not started")}</td>
                    <td>{r.expiresAt ? formatDate(r.expiresAt) : "—"}</td>
                    <td className="text-right tabular">
                      {formatBytes(r.usedBytes)} / {formatPlanData(r.limitBytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState illustration="sim" title={STATE_EMPTY[state]} description="Packages assigned from this template show here." />
        )}
        {t.packages.counts[state] > rows.length ? <p className="px-4 pb-3 text-small text-fg-3">{tt("The newest {n} of {total}.", { n: rows.length, total: t.packages.counts[state] })}</p> : null}
      </GlassCard>
    </div>
  );
}

/** Ours: which resellers may sell it (the status is in the header). */
function SettingsTab({ t, canEdit }: { t: PlanDetail; canEdit: boolean }) {
  const [all, setAll] = useState(t.allowedResellerIds === null);
  const [chosen, setChosen] = useState<string[]>(t.allowedResellerIds ?? []);
  const { run, pending } = useAction();
  const { t: tt } = useI18n();
  const removed = all ? [] : (t.allowedResellerIds ?? t.resellerPrices.map((r) => r.resellerId)).filter((x) => !chosen.includes(x));
  const save = () => run(() => catalogueApi.updatePlanSettings(t.id, { allowedResellerIds: all ? null : chosen }), { success: tt("Settings saved") });
  return (
    <GlassCard className="flex max-w-2xl flex-col gap-5">
      <div>
        <p className="mb-2 text-small font-medium text-fg-2">{tt("Which resellers may sell it")}</p>
        <label className="mb-2 flex items-center gap-2 text-body">
          <Checkbox checked={all} onCheckedChange={(c) => setAll(c === true)} disabled={!canEdit} />
          {tt("All resellers")}
        </label>
        {!all ? (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {t.resellerPrices.map((r) => (
              <label key={r.resellerId} className="flex items-center gap-2 text-body">
                <Checkbox checked={chosen.includes(r.resellerId)} disabled={!canEdit} onCheckedChange={(c) => setChosen((x) => (c === true ? [...x, r.resellerId] : x.filter((y) => y !== r.resellerId)))} />
                {r.name}
              </label>
            ))}
          </div>
        ) : null}
        {removed.length && canEdit ? <p className="mt-2 text-small text-fg-3">{tt("Resellers no longer allowed can't assign new packages; packages they already sold keep working.")}</p> : null}
      </div>
      {canEdit ? (
        <Button className="self-start" disabled={pending || (!all && chosen.length === 0)} onClick={save}>
          Save settings
        </Button>
      ) : (
        <p className="text-small text-fg-3">{tt("Only admins change these.")}</p>
      )}
    </GlassCard>
  );
}
