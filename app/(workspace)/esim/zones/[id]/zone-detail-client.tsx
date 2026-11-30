"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, ChevronRight, Columns3, FileDown, GitBranchPlus, MoveRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { FitPage, useFit } from "@/components/platform/fit-page";
import { CopyButton, DemoZoneChip, FilterSelect, SearchInput } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { NetworkBadges } from "@/components/platform/network-badges";
import { EmptyState } from "@/components/platform/primitives";
import { LiveGlobe } from "@/components/platform/three/lazy";
import { FactChip, TemplateStatusChip, ZoneUseChip } from "@/components/platform/zone-bits";
import { ZoneMoveDialog } from "@/components/platform/zone-move-dialog";
import { ZoneReserveCard } from "@/components/platform/zone-reserve-card";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { errorMessage } from "@/lib/api/errors";
import { peopleApi } from "@/lib/api/people";
import { exportCsv, exportPdf, exportXlsx, type ExportColumn } from "@/lib/exports";
import { countryFlag } from "@/lib/platform/coverage";
import { formatPerGb, formatPerMb } from "@/lib/platform/money";
import type { ZoneDetail, ZonePageNetwork } from "@/lib/platform/types";
import { countryExtremes } from "@/lib/platform/zone-builder";
import { cn } from "@/lib/utils";

/**
 * One location zone (admin/staff): header, price summary, the network that
 * sets the default hold, the templates on it, a small map, and its networks
 * grouped by country with supplier cost and the price for retail or one
 * reseller. Admins build a new version from it or move templates to it.
 */
export function ZoneDetailClient({ id }: { id: string }) {
  const { me, rules } = usePermission();
  const canEdit = rules.canEditPlans(me);
  const [resellerId, setResellerId] = useState<string | null>(null);
  const { data: z, error } = useResource(() => catalogueApi.getZone(id, { resellerId }), [id, resellerId], true, { keepPrevious: true });
  const [moving, setMoving] = useState(false);

  if (error && !z)
    return (
      <EmptyState
        illustration="globe"
        title="Location zone not found"
        description={errorMessage(error)}
        action={
          <Button asChild variant="secondary">
            <Link href="/esim/zones">Back to location zones</Link>
          </Button>
        }
      />
    );

  return (
    <FitPage>
      <Button asChild variant="ghost" size="sm" className="-ml-2 self-start">
        <Link href="/esim/zones">
          <ArrowLeft strokeWidth={1.5} />
          Location zones
        </Link>
      </Button>
      {!z ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-40" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <>
          <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 text-title font-semibold">
                {z.name}
                {z.demoZone ? <DemoZoneChip /> : null}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-small text-fg-2">
                  Supplier zone ID <span className="font-mono text-fg">{z.supplierZoneId}</span>
                  <CopyButton value={z.supplierZoneId} label="Copy supplier zone ID" className="size-6" />
                </span>
                <FactChip>{z.sponsor}</FactChip>
                <FactChip>{z.networkProfile}</FactChip>
                <FactChip>
                  {z.countryCount} countr{z.countryCount === 1 ? "y" : "ies"}
                </FactChip>
                <FactChip>
                  {z.networkCount} network{z.networkCount === 1 ? "" : "s"}
                </FactChip>
                {z.unpricedNetworks ? <FactChip tone="warning">{z.unpricedNetworks} without price</FactChip> : null}
                <ZoneUseChip inUse={z.inUse} />
              </div>
              {z.builtFrom ? (
                <p className="mt-1.5 text-small text-fg-3">
                  New version of{" "}
                  <Link href={`/esim/zones/${z.builtFrom.id}`} className="text-fg-2 hover:underline">
                    {z.builtFrom.name}
                  </Link>
                </p>
              ) : null}
            </div>
            {canEdit ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button variant="secondary" onClick={() => setMoving(true)}>
                  <MoveRight strokeWidth={1.75} />
                  Move templates here
                </Button>
                <Button asChild>
                  <Link href={`/esim/zones/new?from=${z.id}`}>
                    <GitBranchPlus strokeWidth={1.75} />
                    Build a new version
                  </Link>
                </Button>
              </div>
            ) : null}
          </header>
          <Summary z={z} canEdit={canEdit} />
          <NetworksCard z={z} resellerId={resellerId} setResellerId={setResellerId} />
          {canEdit ? <ZoneMoveDialog open={moving} onOpenChange={setMoving} zone={z} source="pick" /> : null}
        </>
      )}
    </FitPage>
  );
}

function Summary({ z, canEdit }: { z: ZoneDetail; canEdit: boolean }) {
  const countries = useMemo(() => [...new Set(z.networks.map((n) => n.iso2).filter((x) => /^[A-Z]{2}$/.test(x)))], [z.networks]);
  const s = z.perGb;
  return (
    <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-[170px_minmax(0,1fr)_240px]">
      <GlassCard className="!p-4" data-testid="zone-price-summary">
        <h2 className="text-small font-medium text-fg-2">Supplier price per GB</h2>
        {s ? (
          <dl className="mt-2 flex flex-col gap-1.5">
            {(
              [
                ["Min", s.min],
                ["Median", s.median],
                ["Max", s.max],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-2">
                <dt className="text-small text-fg-3">{k}</dt>
                <dd className="text-body font-semibold tabular">{formatPerGb(v / 1024)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-2 text-body text-fg-3">No priced networks.</p>
        )}
        {z.spreadWarning && s ? (
          <p className="mt-2 flex items-start gap-1.5 text-small text-fg-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" strokeWidth={1.75} />
            Wide spread: {s.spread.toFixed(0)}× the cheapest (warning above {z.spreadThreshold}×).
          </p>
        ) : null}
      </GlassCard>
      <ZoneReserveCard z={z} canEdit={canEdit} />
      <div className="flex flex-col gap-3 sm:col-span-2 xl:col-span-1">
      <GlassCard className="flex-1 !p-4" data-testid="zone-templates">
        <h2 className="text-small font-medium text-fg-2">Templates using this zone ({z.templates.length})</h2>
        {z.templates.length ? (
          <ul className="mt-2 flex max-h-24 flex-col gap-1 overflow-y-auto">
            {z.templates.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2">
                <Link href={`/esim/plans/${t.id}`} className="truncate text-body hover:underline focus-visible:outline-2 focus-visible:outline-primary">
                  {t.name}
                </Link>
                <TemplateStatusChip status={t.status} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-body text-fg-3">None. This zone is unused; it stays listed so it can be used again.</p>
        )}
      </GlassCard>
      <GlassCard className="relative h-32 shrink-0 overflow-hidden !p-0" data-testid="zone-map">
        <LiveGlobe mode="compact" look="map" lit={countries} focusCountry={countries.length === 1 ? countries[0] : null} initialView={[35, 15]} />
        <p className="pointer-events-none absolute bottom-2 left-3 text-small text-fg-3">
          {countries.length} countr{countries.length === 1 ? "y" : "ies"} lit
        </p>
      </GlassCard>
      </div>
    </div>
  );
}

type Group = { iso2: string; country: string; nets: ZonePageNetwork[] };

function NetworksCard({ z, resellerId, setResellerId }: { z: ZoneDetail; resellerId: string | null; setResellerId: (v: string | null) => void }) {
  const fit = useFit();
  const { me } = usePermission();
  const resellers = useResource(() => peopleApi.listResellerOptions(), ["reseller-options"]);
  const [q, setQ] = useState("");
  const [voiceSms, setVoiceSms] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const groups = useMemo<Group[]>(() => {
    const by = new Map<string, ZonePageNetwork[]>();
    for (const n of z.networks) by.set(n.iso2, [...(by.get(n.iso2) ?? []), n]);
    const needle = q.trim().toLowerCase();
    return [...by.entries()]
      .map(([iso2, nets]) => ({ iso2, country: nets[0]!.country, nets }))
      .filter((g) => !needle || g.country.toLowerCase().includes(needle) || g.iso2.toLowerCase() === needle || g.nets.some((n) => n.operator.toLowerCase().includes(needle) || n.tadigs.some((t) => t.toLowerCase().includes(needle)) || n.mccMnc.includes(needle)))
      .sort((a, b) => a.country.localeCompare(b.country));
  }, [z.networks, q]);
  // single-country zones start expanded
  const [open, setOpen] = useState<Set<string>>(() => new Set(groups.length === 1 ? [groups[0]!.iso2] : []));
  const extremes = useMemo(() => countryExtremes(z.networks), [z.networks]);
  const priceFor = z.priceFor.kind === "retail" ? "Retail" : z.priceFor.name;
  const allOpen = groups.length > 0 && groups.every((g) => open.has(g.iso2));
  const cols = 10 + (voiceSms ? 2 : 0);

  const doExport = async (format: "csv" | "xlsx" | "pdf") => {
    if (!me) return;
    setExporting(format);
    const note = (n: ZonePageNetwork) => (n.costPerMb === null ? "No price" : extremes.get(n.iso2)?.cheapest === n.id ? "Cheapest" : extremes.get(n.iso2)?.dearest === n.id ? "Most expensive" : "");
    const columns: ExportColumn<ZonePageNetwork>[] = [
      { header: "Country", value: (n) => n.country, width: 20 },
      { header: "Country code", value: (n) => n.iso2, width: 10 },
      { header: "Operator", value: (n) => n.operator, width: 24 },
      { header: "TADIG", value: (n) => n.tadigs.join(" "), width: 12 },
      { header: "MCC-MNC", value: (n) => n.mccMnc.replace(/,/g, " "), width: 16 },
      { header: "Supplier €/MB", value: (n) => n.costPerMb, width: 14 },
      { header: "Supplier €/GB", value: (n) => (n.costPerMb === null ? null : Math.round(n.costPerMb * 1024 * 100) / 100), width: 14 },
      { header: `${priceFor} €/GB`, value: (n) => (n.pricePerMb === null ? null : Math.round(n.pricePerMb * 1024 * 100) / 100), width: 16 },
      { header: "4G", value: (n) => (n.lte ? "Yes" : "No"), width: 6 },
      { header: "5G", value: (n) => (n.nr ? "Yes" : "No"), width: 6 },
      { header: "VoLTE", value: (n) => (n.volte ? "Yes" : "No"), width: 7 },
      { header: "Note", value: note, width: 14 },
    ];
    const rows = groups.flatMap((g) => g.nets);
    const base = `zone-${z.name.replace(/[^\w-]+/g, "_")}-${z.supplierZoneId}`;
    try {
      if (format === "csv") exportCsv(`${base}.csv`, columns, rows);
      else if (format === "xlsx") await exportXlsx(`${base}.xlsx`, z.name.slice(0, 30), columns, rows);
      else
        await exportPdf({
          fileName: `${base}.pdf`,
          title: `Location zone ${z.name} (${z.supplierZoneId})`,
          subtitle: `${z.sponsor} · ${z.networkProfile} · ${z.countryCount} countries · ${z.networkCount} networks · prices for ${priceFor}`,
          columns: columns.map((c) => ({ ...c, value: (n: ZonePageNetwork) => { const v = c.value(n); return typeof v === "number" ? (c.header.includes("€/MB") ? formatPerMb(v) : `€${v.toFixed(2)}`) : v; } })),
          rows,
          watermark: { fullName: me.fullName, username: me.username },
          rightAligned: ["Supplier €/MB", "Supplier €/GB", `${priceFor} €/GB`],
        });
    } finally {
      setExporting(null);
    }
  };

  return (
    <section className={cn("glass-card flex flex-col !p-0", fit && "min-h-0 flex-1")} aria-label="Networks in this zone">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Country, operator, TADIG or MCC-MNC" />
        <FilterSelect
          label="Price for"
          value={resellerId}
          onChange={setResellerId}
          all="Price for: Retail"
          options={(resellers.data ?? []).map((r) => ({ value: r.id, label: `Price for: ${r.name}` }))}
          className="sm:w-56"
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" aria-label="Choose columns">
              <Columns3 strokeWidth={1.5} />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Optional columns</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={(e) => {
                e.preventDefault();
                setVoiceSms((v) => !v);
              }}
            >
              <span className="grid size-4 place-items-center">{voiceSms ? <Check strokeWidth={2} /> : null}</span>
              Voice and SMS prices
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="sm" onClick={() => setOpen(allOpen ? new Set() : new Set(groups.map((g) => g.iso2)))}>
          {allOpen ? "Collapse all" : "Expand all"}
        </Button>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {(["csv", "xlsx", "pdf"] as const).map((f) => (
            <Button key={f} variant="secondary" size="sm" disabled={!!exporting} onClick={() => doExport(f)} aria-label={`Export the networks as ${f === "xlsx" ? "Excel" : f.toUpperCase()}`}>
              <FileDown strokeWidth={1.5} />
              {f === "xlsx" ? "Excel" : f.toUpperCase()}
            </Button>
          ))}
        </span>
      </div>
      <div className={cn("overflow-auto", fit && "min-h-0 flex-1")} data-testid="zone-networks-scroller">
        {!groups.length ? (
          <EmptyState illustration="signal" title="No networks match" description="Try another country, operator, TADIG or MCC-MNC." />
        ) : (
          <table className="w-full min-w-[1080px] text-body" aria-label="Networks grouped by country">
            <thead className="sticky top-0 z-10 bg-[var(--surface-1)] text-left text-small text-fg-3 backdrop-blur">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                <th>Country / operator</th>
                <th>Code</th>
                <th>TADIG</th>
                <th>MCC-MNC</th>
                <th className="text-right">Supplier €/MB</th>
                <th className="text-right">Supplier €/GB</th>
                <th className="text-right">{priceFor} €/GB</th>
                {voiceSms ? (
                  <>
                    <th className="text-right">Voice €/min</th>
                    <th className="text-right">SMS €</th>
                  </>
                ) : null}
                <th>Technology</th>
                <th />
                <th />
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const isOpen = open.has(g.iso2) || !!q.trim();
                const priced = g.nets.filter((n) => n.costPerMb !== null).map((n) => n.costPerMb!);
                return (
                  <Fragment key={g.iso2}>
                    <tr className="border-t border-border bg-surface-2/40" data-country={g.iso2}>
                      <td colSpan={cols} className="px-3 py-2">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setOpen((s) => (s.has(g.iso2) ? new Set([...s].filter((x) => x !== g.iso2)) : new Set(s).add(g.iso2)))}
                          className="flex items-center gap-2 font-medium focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} strokeWidth={1.75} />
                          {countryFlag(g.iso2)} {g.country}
                          <span className="font-normal text-fg-3">
                            · {g.nets.length} network{g.nets.length === 1 ? "" : "s"}
                            {priced.length ? ` · ${formatPerGb(Math.min(...priced))}${priced.length > 1 ? `–${formatPerGb(Math.max(...priced))}` : ""}/GB` : " · no price"}
                          </span>
                        </button>
                      </td>
                    </tr>
                    {isOpen ? g.nets.map((n) => <NetworkRow key={n.id} n={n} extremes={extremes.get(n.iso2)} voiceSms={voiceSms} />) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function NetworkRow({ n, extremes, voiceSms }: { n: ZonePageNetwork; extremes?: { cheapest: string; dearest: string }; voiceSms: boolean }) {
  const [allMcc, setAllMcc] = useState(false);
  const mcc = n.mccMnc.split(",").map((m) => m.trim()).filter(Boolean);
  const mark = extremes?.cheapest === n.id ? "cheapest" : extremes?.dearest === n.id ? "dearest" : null;
  return (
    <tr className="border-t border-border/50 [&>td]:px-3 [&>td]:py-1.5" data-network={n.operator}>
      <td className="pl-10">{n.operator}</td>
      <td className="font-mono text-small text-fg-3">{n.iso2}</td>
      <td className="font-mono text-small">{n.tadigs.join(", ")}</td>
      <td className="font-mono text-small">
        {allMcc ? mcc.join(", ") : mcc[0]}
        {mcc.length > 1 && !allMcc ? (
          <button type="button" onClick={() => setAllMcc(true)} className="ml-1.5 rounded-full border border-border px-1.5 text-[11px] text-fg-2 hover:text-fg" aria-label={`Show all ${mcc.length} MCC-MNC codes`}>
            +{mcc.length - 1}
          </button>
        ) : null}
      </td>
      <td className="text-right tabular">{n.costPerMb === null ? "—" : formatPerMb(n.costPerMb)}</td>
      <td className="text-right tabular">{n.costPerMb === null ? "—" : formatPerGb(n.costPerMb)}</td>
      <td className="text-right tabular">{n.pricePerMb === null ? "—" : formatPerGb(n.pricePerMb)}</td>
      {voiceSms ? (
        <>
          <VoiceSmsCell />
          <VoiceSmsCell />
        </>
      ) : null}
      <td>
        <NetworkBadges lte={n.lte} fiveG={n.nr} volte={n.volte} />
      </td>
      <td>
        {n.costPerMb === null ? (
          <span className="inline-flex h-5 items-center rounded-full border border-[color-mix(in_oklab,var(--warning)_45%,transparent)] px-2 text-[11px] font-medium text-warning">No price</span>
        ) : null}
      </td>
      <td>{mark ? <span className={cn("text-small", mark === "cheapest" ? "text-accent" : "text-warning")}>{mark === "cheapest" ? "Cheapest" : "Most expensive"}</span> : null}</td>
    </tr>
  );
}

function VoiceSmsCell() {
  return (
    <td className="text-right text-fg-3">
      <Tooltip content="Not in the supplier price list yet (data-only packages in v1).">
        <button type="button" aria-label="Not in the supplier price list yet">
          —
        </button>
      </Tooltip>
    </td>
  );
}
