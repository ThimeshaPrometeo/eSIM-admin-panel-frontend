"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, ChevronRight, Columns3, Info, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { FitPage } from "@/components/platform/fit-page";
import { FIT_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { DemoZoneChip, FilterSelect, SearchInput } from "@/components/platform/fields";
import { EmptyState, PageHeader } from "@/components/platform/primitives";
import { StatusChip } from "@/components/platform/status-chip";
import { TemplateWizard } from "@/components/platform/template-wizard";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { countryFlag } from "@/lib/platform/coverage";
import { formatRelative } from "@/lib/platform/dates";
import { formatMoney, formatPerGb } from "@/lib/platform/money";
import type { StatusInfo } from "@/lib/platform/status";
import { SPONSORS, type SponsorId } from "@/lib/platform/sponsors";
import { formatSpeed, recurringShort, TEMPLATE_STATUS_LABEL, type TemplateStatus } from "@/lib/platform/template-form";
import type { Plan } from "@/lib/platform/types";
import { formatPlanData } from "@/lib/platform/units";
import { cn } from "@/lib/utils";

const regionNames = typeof Intl !== "undefined" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;

/** Our lifecycle as a chip: Draft (not sellable), Available, Retired (no new sales). */
export const TEMPLATE_STATUS_CHIP: Record<TemplateStatus, StatusInfo> = {
  draft: { label: TEMPLATE_STATUS_LABEL.draft, tone: "info" },
  available: { label: TEMPLATE_STATUS_LABEL.available, tone: "positive" },
  retired: { label: TEMPLATE_STATUS_LABEL.retired, tone: "neutral" },
};

type OptionalColumn = "operators" | "tadigs" | "mccMncs";
const OPTIONAL: { id: OptionalColumn; label: string }[] = [
  { id: "operators", label: "Operators" },
  { id: "tadigs", label: "TADIGs" },
  { id: "mccMncs", label: "MCC-MNC" },
];

/**
 * Package templates (spec 8.10): the supplier's prepaid package templates,
 * grouped by location zone. Our lifecycle (Draft / Available / Retired) is
 * shown here and changed on the template page, with a confirmation. Search
 * also finds a template by any network of its zone (country, operator, TADIG,
 * MCC-MNC) and says which. Admin creates templates; staff read only.
 */
export function PlansClient() {
  const { me, rules } = usePermission();
  const canEdit = rules.canEditPlans(me);
  const isAdmin = me?.role === "admin";
  // read here (FitPage provides it only to its children)
  const fit = useMediaQuery(FIT_QUERY);
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<TemplateStatus | null>(null);
  const [sponsor, setSponsor] = useState<SponsorId | null>(null);
  const [zoneId, setZoneId] = useState<string | null>(() => params.get("zone"));
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState<Set<OptionalColumn>>(new Set());
  const [wizard, setWizard] = useState(false);
  const { data, loading, error } = useResource(() => catalogueApi.listPlans({ q, status, zoneId, sponsor }), [q, status, zoneId, sponsor]);
  const zones = useResource(() => catalogueApi.listZones(), ["zones"]);
  const sync = useResource(() => catalogueApi.getTemplateSettings(), ["template-settings"]);
  const { run, pending } = useAction();

  const groups = useMemo(() => {
    const by = new Map<string, Plan[]>();
    for (const p of data ?? []) by.set(p.zoneId, [...(by.get(p.zoneId) ?? []), p]);
    return [...by.values()].map((rows) => ({ zone: rows[0]!, rows: rows.sort((a, b) => a.name.localeCompare(b.name)) })).sort((a, b) => a.zone.zoneName.localeCompare(b.zone.zoneName));
  }, [data]);
  const toggle = (id: string) => setClosed((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : new Set(c).add(id)));
  const toggleExtra = (id: OptionalColumn) => setExtra((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : new Set(c).add(id)));
  const cols = (isAdmin ? 12 : 11) + extra.size;

  return (
    <FitPage>
      <PageHeader
        title="Package templates"
        description="The supplier's prepaid package templates. A package assigned to an eSIM comes from one; usage is billed per MB at the network's price."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-small text-fg-3" data-testid="ocs-sync-time">
              {sync.data ? `Synced from OCS ${formatRelative(sync.data.syncedAt)}` : " "}
              {sync.data?.pending.length ? ` · ${sync.data.pending.length} waiting to sync` : ""}
            </span>
            {canEdit ? (
              <Button variant="secondary" disabled={pending} onClick={() => run(() => catalogueApi.syncTemplates(), { success: (r) => (r.created || r.updated ? `Synced: ${r.created} new, ${r.updated} changed` : "Synced from OCS: no changes") })}>
                <RefreshCw strokeWidth={1.75} className={cn(pending && "animate-spin")} />
                Sync from OCS
              </Button>
            ) : null}
            {canEdit ? (
              <Button onClick={() => setWizard(true)}>
                <Plus strokeWidth={1.75} />
                Create template
              </Button>
            ) : null}
          </div>
        }
      />
      <section className={cn("glass-card flex flex-col !p-0", fit && "min-h-0 flex-1")}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <SearchInput value={q} onChange={setQ} placeholder="Name, country, operator, TADIG or MCC-MNC" className="sm:w-80" />
          <FilterSelect label="Status" value={status} onChange={setStatus} all="Any status" options={(["draft", "available", "retired"] as const).map((s) => ({ value: s, label: TEMPLATE_STATUS_LABEL[s] }))} className="sm:w-36" />
          <FilterSelect label="eSIM sponsor" value={sponsor} onChange={setSponsor} all="All sponsors" options={SPONSORS.map((s) => ({ value: s.id, label: s.id }))} className="sm:w-36" />
          <FilterSelect label="Location zone" value={zoneId} onChange={setZoneId} all="All zones" options={(zones.data ?? []).map((z) => ({ value: z.id, label: z.demoZone ? `${z.name} (demo)` : z.name }))} className="sm:w-44" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" size="sm" aria-label="Columns">
                <Columns3 strokeWidth={1.5} />
                Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-w-72">
              <DropdownMenuLabel>Optional columns</DropdownMenuLabel>
              {OPTIONAL.map((c) => (
                <DropdownMenuItem
                  key={c.id}
                  role="menuitemcheckbox"
                  aria-checked={extra.has(c.id)}
                  onSelect={(e) => {
                    e.preventDefault();
                    toggleExtra(c.id);
                  }}
                >
                  <span className={cn("grid size-4 place-items-center rounded-[4px] border", extra.has(c.id) ? "border-primary bg-primary-solid" : "border-border-strong")}>
                    {extra.has(c.id) ? <span className="size-1.5 rounded-[1px] bg-on-solid" /> : null}
                  </span>
                  {c.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <p className="px-3 py-1.5 text-small text-fg-3">The full lists are always on the template&apos;s Coverage tab and the zone page.</p>
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="ml-auto text-small text-fg-3">{data ? `${data.length} template${data.length === 1 ? "" : "s"} in ${groups.length} zone${groups.length === 1 ? "" : "s"}` : ""}</span>
        </div>
        <div className={cn("overflow-auto", fit && "min-h-0 flex-1")} data-testid="templates-scroller">
          {error ? (
            <EmptyState illustration="sim" title="Couldn't load the templates" description="Try again in a moment." />
          ) : loading && !data ? (
            <div className="flex flex-col gap-2 p-3">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : !groups.length ? (
            <EmptyState illustration="sim" title="No templates match" description="Try another search, status, sponsor or zone." action={canEdit ? <Button onClick={() => setWizard(true)}>Create template</Button> : undefined} />
          ) : (
            <table className="w-full min-w-[1000px] text-body" aria-label="Package templates">
              <thead className="sticky top-0 z-10 bg-[var(--surface-1)] text-left text-small text-fg-3 backdrop-blur">
                <tr className="[&>th]:px-2 [&>th]:py-2 [&>th]:align-bottom [&>th]:font-medium">
                  <th>Template name</th>
                  <th>eSIM sponsor</th>
                  <th>Location zone</th>
                  <th className="text-right">Countries</th>
                  {extra.has("operators") ? <th className="text-right">Operators</th> : null}
                  {extra.has("tadigs") ? <th className="text-right">TADIGs</th> : null}
                  {extra.has("mccMncs") ? <th className="text-right">MCC-MNC</th> : null}
                  <th className="text-right">Data</th>
                  <th className="text-right">Valid (days)</th>
                  <th>Recurring</th>
                  <th>Throttling</th>
                  {isAdmin ? (
                    <th className="text-right">
                      <span className="inline-flex items-center gap-1">
                        Supplier cost per GB
                        <Tooltip content="What the supplier charges us for 1 GB in this zone, before our markup. Each network has its own price, so it's a range: the cheapest network to the most expensive. Below it, the typical (median) network. The hold is sized for the most expensive network.">
                          <button type="button" aria-label="About the supplier cost per GB" className="text-fg-3 hover:text-fg">
                            <Info className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </Tooltip>
                      </span>
                    </th>
                  ) : null}
                  <th className="text-right">Hold</th>
                  <th>Status</th>
                  <th className="w-20 text-right">Active packages</th>
                </tr>
              </thead>
              <tbody>
                {groups.map(({ zone, rows }) => {
                  const open = !closed.has(zone.zoneId);
                  return (
                    <Fragment key={zone.zoneId}>
                      <tr className="border-y border-border bg-surface-2/50" data-zone-group={zone.zoneName}>
                        <td colSpan={cols} className="px-2.5 py-2">
                          <span className="flex flex-wrap items-center gap-2">
                            <button type="button" onClick={() => toggle(zone.zoneId)} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${zone.zoneName}`} className="rounded-control p-0.5 focus-visible:outline-2 focus-visible:outline-primary">
                              <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} strokeWidth={1.75} />
                            </button>
                            <Link href={`/esim/zones/${zone.zoneId}`} className="text-body font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-primary">
                              {zone.zoneName}
                            </Link>
                            {zone.demoZone ? <DemoZoneChip /> : null}
                            <span className="text-body text-fg-3">
                              · {zone.sponsor} · {zone.countryCount} countr{zone.countryCount === 1 ? "y" : "ies"} · {rows.length} template{rows.length === 1 ? "" : "s"}
                            </span>
                          </span>
                        </td>
                      </tr>
                      {open ? rows.map((p) => <TemplateRow key={p.id} p={p} isAdmin={isAdmin} extra={extra} />) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
      <TemplateWizard open={wizard} onOpenChange={setWizard} />
    </FitPage>
  );
}

/** A count that shows the full list on hover. */
function CountList({ items, label, render }: { items: string[]; label: string; render?: (x: string) => ReactNode }) {
  if (!items.length) return <>0</>;
  return (
    <Tooltip
      content={
        <span className="block max-h-48 max-w-80 overflow-hidden">
          {items.slice(0, 40).map((x) => (
            <span key={x} className="mr-1.5 inline-block">
              {render ? render(x) : x}
            </span>
          ))}
          {items.length > 40 ? <span className="text-fg-3">and {items.length - 40} more</span> : null}
        </span>
      }
    >
      <button type="button" aria-label={`${items.length} ${label}`} className="underline decoration-dotted underline-offset-4">
        {items.length}
      </button>
    </Tooltip>
  );
}

function TemplateRow({ p, isAdmin, extra }: { p: Plan; isAdmin: boolean; extra: Set<OptionalColumn> }) {
  return (
    <tr className="border-b border-border/60 transition-colors hover:bg-surface-3/40 [&>td]:whitespace-nowrap [&>td]:px-2 [&>td]:py-2.5" data-template={p.name}>
      <td className="!whitespace-normal">
        <Link href={`/esim/plans/${p.id}`} className="font-medium hover:underline focus-visible:outline-2 focus-visible:outline-primary">
          {p.name}
        </Link>
        {p.match ? (
          <span className="mt-0.5 block text-small text-fg-3" data-testid="search-match">
            matches: {p.match}
          </span>
        ) : null}
      </td>
      <td>{p.sponsor}</td>
      <td>
        <Link href={`/esim/zones/${p.zoneId}`} className="text-fg-2 hover:text-fg hover:underline">
          {p.zoneName}
        </Link>
      </td>
      <td className="text-right tabular">
        <CountList
          items={p.countries}
          label="countries"
          render={(iso) => (
            <>
              {countryFlag(iso)} {regionNames?.of(iso) ?? iso}
            </>
          )}
        />
      </td>
      {extra.has("operators") ? (
        <td className="text-right tabular">
          <CountList items={p.operators} label="operators" />
        </td>
      ) : null}
      {extra.has("tadigs") ? (
        <td className="text-right tabular">
          <CountList items={p.tadigs} label="TADIGs" />
        </td>
      ) : null}
      {extra.has("mccMncs") ? (
        <td className="text-right tabular">
          <CountList items={p.mccMncs} label="MCC-MNCs" />
        </td>
      ) : null}
      <td className="text-right tabular">{formatPlanData(p.dataBytes)}</td>
      <td className="text-right tabular">{p.validityDays}</td>
      <td className="min-w-[108px] !whitespace-normal">{recurringShort(p.recurring)}</td>
      <td>
        {p.throttling ? (
          <Tooltip content={`${p.throttling.thresholds.map((t) => `${t.percent}% → ${formatSpeed(t.kbps)}`).join(", ")}; ${p.throttling.onFail === "keep" ? "keep using without limit" : "block the package"} if the limit can't be applied`}>
            <button type="button" className="underline decoration-dotted underline-offset-4">
              On
            </button>
          </Tooltip>
        ) : (
          <span className="text-fg-3">Off</span>
        )}
      </td>
      {isAdmin ? (
        <td className="text-right tabular">
          {p.costPerMb ? (
            <span className="flex flex-col items-end leading-tight">
              <span>
                {formatPerGb(p.costPerMb.min)} – {formatPerGb(p.costPerMb.max)}
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-small text-fg-3">
                typically {formatPerGb(p.costPerMb.typical)}
                {p.spreadRatio && p.spreadRatio > 3 ? (
                  <Tooltip content={`The most expensive network costs ${p.spreadRatio.toFixed(0)} times the cheapest. The hold covers all the data on the most expensive network, so it's high${p.holdOverride ? "; this template uses a hold set by the admin instead" : "; consider a hold override"}.`}>
                    <button type="button" aria-label={`Large price spread: ${p.spreadRatio.toFixed(0)} times`} className="text-warning">
                      <AlertTriangle className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </Tooltip>
                ) : null}
              </span>
            </span>
          ) : (
            "-"
          )}
        </td>
      ) : null}
      <td className="text-right tabular">
        {formatMoney(p.holdOverride ?? p.defaultHold)}
        {p.holdOverride ? (
          <Tooltip content="Hold set by the admin (override) instead of the calculated one.">
            <button type="button" aria-label="Hold override" className="ml-1 text-fg-3">
              *
            </button>
          </Tooltip>
        ) : null}
      </td>
      <td>
        <span className="flex items-center gap-2">
          <StatusChip status={TEMPLATE_STATUS_CHIP[p.status]} />
          {p.allowedResellerIds ? (
            <Tooltip content="Only some resellers may sell it (template Settings).">
              <span className="text-small text-fg-3">{p.allowedResellerIds.length} only</span>
            </Tooltip>
          ) : null}
        </span>
      </td>
      <td className="text-right tabular">{p.activePackages}</td>
    </tr>
  );
}
