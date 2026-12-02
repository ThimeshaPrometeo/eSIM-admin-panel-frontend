"use client";

import { SPONSORS, type SponsorId } from "@/lib/platform/sponsors";
import { recurringShort } from "@/lib/platform/template-form";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoZoneChip, FilterSelect, SearchInput } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { NetworkBadges } from "@/components/platform/network-badges";
import { EmptyState } from "@/components/platform/primitives";
import { LiveGlobe } from "@/components/platform/three/lazy";
import { useGraphicsTier } from "@/components/platform/three/use-graphics-tier";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { useMediaQuery, FIT_QUERY } from "@/hooks/use-media-query";
import { catalogueApi } from "@/lib/api/catalogue";
import { peopleApi } from "@/lib/api/people";
import { countryFlag, priceTones } from "@/lib/platform/coverage";
import { formatPerGb } from "@/lib/platform/money";
import { formatPlanData } from "@/lib/platform/units";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type ZoomAction = "in" | "out" | "reset";
type ColourBy = "coverage" | "price";

/** Coverage (spec 8.12): interactive globe ↔ filterable country list, networks and prices for the selected country. */
export function CoverageClient() {
  const { t, country, name } = useI18n();
  const { can, isTenant } = usePermission();
  const fit = useMediaQuery(FIT_QUERY);
  const tier = useGraphicsTier();
  // admin/staff: supplier cost, or one reseller's prices
  const [priceFor, setPriceFor] = useState<string | null>(null);
  const [colourBy, setColourBy] = useState<ColourBy>("coverage");
  const [zoomReq, setZoomReq] = useState<{ id: number; action: ZoomAction } | undefined>(undefined);
  const zoom = (action: ZoomAction) => setZoomReq((r) => ({ id: (r?.id ?? 0) + 1, action }));
  const tipRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [tech, setTech] = useState<"4g" | "5g" | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [zoneId, setZoneId] = useState<string | null>(null);
  // admin/staff: countries in a plan, or priced ones no plan reaches
  const [reach, setReach] = useState<"in" | "out" | null>(null);
  // templates and network prices belong to a sponsor (default: all)
  const [sponsor, setSponsor] = useState<SponsorId | null>(null);
  const [picked, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const countries = useResource(() => catalogueApi.listCoverageCountries({ q, tech, planId, zoneId, resellerId: priceFor, scope: isTenant ? "all" : "plans", sponsor }), [q, tech, planId, zoneId, priceFor, isTenant, sponsor]);
  const resellers = useResource(() => peopleApi.listResellerOptions(), ["reseller-options"], isTenant);
  const priceForName = priceFor ? (resellers.data?.find((r) => r.id === priceFor)?.name ?? null) : null;
  const plans = useResource(() => catalogueApi.listPlansCatalogue(), ["coverage-plans"], can("sell_esim") || can("plans") || can("reseller_plans"));
  const zones = useResource(() => catalogueApi.listZones(), ["zones"], isTenant);
  const list = useMemo(() => (countries.data ?? []).filter((c) => !reach || (reach === "in" ? c.inPlan : !c.inPlan)), [countries.data, reach]);
  const inPlanCount = useMemo(() => (countries.data ?? []).filter((c) => c.inPlan).length, [countries.data]);
  const unplanned = useMemo(() => (countries.data ?? []).filter((c) => !c.inPlan).length, [countries.data]);
  // covered = a plan reaches it and at least one of its networks has a price
  const lit = useMemo(() => list.filter((c) => c.inPlan && c.pricedCount > 0).map((c) => c.iso2), [list]);
  // desktop starts on Italy (or the first country); phones show the list first
  const selected = picked ?? (fit && list.length ? (list.find((c) => c.iso2 === "IT")?.iso2 ?? list[0]!.iso2) : null);
  const detail = useResource(() => catalogueApi.getCoverageCountry(selected!, { resellerId: priceFor, sponsor }), [selected, priceFor, sponsor], !!selected);
  const byIso = useMemo(() => new Map(list.map((c) => [c.iso2, c])), [list]);
  const prices = useMemo(() => priceTones(list.filter((c) => c.inPlan)), [list]);
  const tones = colourBy === "price" ? prices.tones : null;
  const priceNoun = isTenant ? (priceForName ? t("{name} prices", { name: priceForName }) : t("supplier cost")) : t("your prices");

  // a country picked on the globe comes into view in the list
  useEffect(() => {
    if (!selected) return;
    document.querySelector(`[data-country="${selected}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [selected]);

  const nameOf = (iso2: string) => country(iso2, byIso.get(iso2)?.name);
  const selectedRow = selected ? byIso.get(selected) : undefined;
  const selectedLabel = selected ? (
    <>
      <span aria-hidden="true" className="mr-1">
        {countryFlag(selected)}
      </span>
      {nameOf(selected)}
      <span className="text-fg-2"> · {selectedRow && !selectedRow.inPlan ? t("not in any template") : selectedRow?.fromPerMb != null ? t("from {price}/GB", { price: formatPerGb(selectedRow.fromPerMb) }) : selectedRow ? t("no price") : t("not covered")}</span>
    </>
  ) : null;
  const hoverRow = hover ? byIso.get(hover) : undefined;
  const moveTip = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = tipRef.current;
    if (!el) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    // keep it inside the panel: flip to the left / above near the edges
    const flipX = x > r.width - 240;
    const flipY = y > r.height - 90;
    el.style.transform = `translate(${x + (flipX ? -14 : 14)}px, ${y + (flipY ? -14 : 14)}px) translate(${flipX ? "-100%" : "0"}, ${flipY ? "-100%" : "0"})`;
  };

  const filters = (
    <div className="flex flex-col gap-2">
      <SearchInput value={q} onChange={setQ} placeholder="Search countries" className="sm:w-full" />
      <div className={cn("grid gap-2", isTenant ? "grid-cols-2" : "grid-cols-1")}>
        <FilterSelect label="Network type" value={tech} onChange={setTech} all="Any network" options={[{ value: "4g", label: "4G" }, { value: "5g", label: "5G" }]} className="sm:w-full" />
        {/* zones are an admin/staff concept: hidden for resellers and assistants */}
        {isTenant ? <FilterSelect label="Zone" value={zoneId} onChange={setZoneId} all="Any zone" options={(zones.data ?? []).map((z) => ({ value: z.id, label: z.demoZone ? t("{name} (demo)", { name: z.name }) : z.name }))} className="sm:w-full" /> : null}
      </div>
      <FilterSelect label="Sponsor" value={sponsor} onChange={setSponsor} all="All sponsors" options={SPONSORS.map((x) => ({ value: x.id, label: x.demoPrices ? `${x.id} ${t("(demo prices)")}` : x.id }))} className="sm:w-full" />
      {isTenant ? (
        <FilterSelect
          label="Templates"
          value={reach}
          onChange={setReach}
          all="All countries"
          className="sm:w-full"
          options={[
            { value: "in", label: "In a package template" },
            { value: "out", label: t("Not in any template ({n})", { n: unplanned }) },
          ]}
        />
      ) : null}
      {isTenant ? (
        <FilterSelect
          label="Prices for"
          value={priceFor}
          onChange={setPriceFor}
          all="Supplier cost"
          className="sm:w-full"
          options={(resellers.data ?? []).map((r) => ({ value: r.id, label: t(r.status === "active" ? "{name} prices" : "{name} prices (suspended)", { name: r.name }) }))}
        />
      ) : null}
      {plans.data ? (
        <FilterSelect
          label="Package template"
          value={planId}
          onChange={setPlanId}
          all="Any template"
          options={plans.data.filter((p) => !p.resellerPlanId).map((p) => ({ value: p.planId, label: name(p.name) }))}
          className="sm:w-full"
        />
      ) : null}
    </div>
  );

  const countryList = (
    <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={t("Countries")}>
      {countries.loading && !countries.data ? (
        <div className="flex flex-col gap-2 p-1">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState illustration="globe" title="No countries match" description="Try another search or filter." />
      ) : (
        list.map((c) => (
          <button
            key={c.iso2}
            data-country={c.iso2}
            role="option"
            aria-selected={selected === c.iso2}
            onClick={() => setSelected(c.iso2)}
            onMouseEnter={() => setHover(c.iso2)}
            onMouseLeave={() => setHover(null)}
            className={cn(
              "flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left transition-colors duration-[180ms] focus-visible:outline-2 focus-visible:outline-primary",
              selected === c.iso2 ? "bg-surface-3 shadow-[inset_0_1px_0_var(--highlight),0_0_0_1px_var(--border)]" : "hover:bg-surface-3/50",
            )}
          >
            <span className="text-[18px] leading-none">{countryFlag(c.iso2)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-body font-medium">{country(c.iso2, c.name)}</span>
                {!c.inPlan ? (
                  <span className="shrink-0 rounded-full border border-[color-mix(in_oklab,var(--warning)_45%,transparent)] px-1.5 text-[10px] font-medium leading-4 text-warning" data-testid="not-in-plan">
                    {t("Not in any template")}
                  </span>
                ) : null}
              </span>
              <span className="block text-small text-fg-3">
                {t(c.networkCount > 1 ? "{n} of {total} networks" : "{n} of {total} network", { n: c.pricedCount, total: c.networkCount })}
                {c.fromPerMb !== null ? ` · ${t("from {price}/GB", { price: formatPerGb(c.fromPerMb) })}` : ` · ${t("no price")}`}
              </span>
            </span>
            {c.nr ? <span className="rounded-full border border-[color-mix(in_oklab,var(--accent)_40%,transparent)] px-1.5 text-[11px] font-medium text-fg">5G</span> : null}
          </button>
        ))
      )}
    </div>
  );

  const panel = selected ? (
    <CountryPanel detail={detail.data} loading={detail.loading} canSell={can("sell_esim", "manage")} showZones={isTenant} priceLabel={isTenant ? (priceForName ? t("{name} price", { name: priceForName }) : t("Supplier cost")) : t("Your price")} onBack={fit ? undefined : () => setSelected(null)} />
  ) : null;

  if (!fit) {
    // phones and tablets: list, then a detail screen
    return (
      <div className="flex flex-col gap-6">
        <header>
          <h1 className="text-title font-semibold">{t("Coverage")}</h1>
          <p className="mt-1 text-body text-fg-2">{t("{n} countries in your templates · prices per GB", { n: inPlanCount })}</p>
        </header>
        {selected ? (
          panel
        ) : (
          <>
            <GlassCard className="relative h-64 overflow-hidden !p-0">
              <LiveGlobe mode="interactive" look="map" lit={lit} tones={tones} selectedCountry={selected} onSelectCountry={setSelected} initialView={[25, 40]} />
            </GlassCard>
            {filters}
            <GlassCard className="!p-2">{countryList}</GlassCard>
          </>
        )}
      </div>
    );
  }

  // desktop: one screen — list | globe | country
  return (
    <div className="grid h-[calc(100dvh-104px)] min-h-[560px] grid-cols-[300px_1fr_360px] gap-3">
      <GlassCard className="flex min-h-0 flex-col gap-3 !p-3">
        <div className="px-1 pt-1">
          <h1 className="text-section font-semibold">{t("Coverage")}</h1>
          <p className="text-small text-fg-2">
            {t("{n} countries in templates", { n: inPlanCount })}
            {unplanned ? ` · ${t("{n} not in any template", { n: unplanned })}` : ""} · {t("{prices} per GB", { prices: priceNoun })}
          </p>
        </div>
        {filters}
        {countryList}
      </GlassCard>
      <GlassCard className="relative min-h-0 overflow-hidden !p-0">
        <div className="absolute inset-0" onPointerMove={moveTip}>
          <LiveGlobe
            mode="interactive"
            look="map"
            lit={lit}
            tones={tones}
            focusCountry={selected}
            focusZoom={3.1}
            selectedCountry={selected}
            selectedLabel={selectedLabel}
            onSelectCountry={setSelected}
            onHoverCountry={setHover}
            zoomRequest={zoomReq}
            initialView={[30, 15]}
          />
          {/* hover tooltip: follows the pointer (moved without re-rendering) */}
          <div
            ref={tipRef}
            role="tooltip"
            className={cn("glass-pop pointer-events-none absolute left-0 top-0 z-10 rounded-control px-3 py-2 transition-opacity duration-150", hover ? "opacity-100" : "opacity-0")}
          >
            {hover ? (
              <>
                <p className="text-body font-medium text-fg">
                  <span aria-hidden="true" className="mr-1.5">
                    {countryFlag(hover)}
                  </span>
                  {nameOf(hover)}
                </p>
                <p className="text-small text-fg-2 tabular">
                  {hoverRow && !hoverRow.inPlan
                    ? t("Not in any template")
                    : hoverRow
                      ? `${t(hoverRow.networkCount === 1 ? "{n} network" : "{n} networks", { n: hoverRow.networkCount })} · ${hoverRow.fromPerMb !== null ? t("from {price}/GB", { price: formatPerGb(hoverRow.fromPerMb) }) : t("no price")}`
                      : t("Not covered")}
                </p>
              </>
            ) : null}
          </div>
        </div>
        {tier === "webgl" ? (
          <>
            <ColourBySwitch value={colourBy} onChange={setColourBy} className="absolute left-3 top-3 z-10" />
            <ZoomControls onZoom={zoom} className="absolute right-3 top-3 z-10" />
            <GlobeLegend colourBy={colourBy} min={prices.min} max={prices.max} className="absolute bottom-3 left-3 z-10" />
          </>
        ) : (
          <p className="pointer-events-none absolute bottom-3 left-4 text-small text-fg-3">{t("Click a country in the list")}</p>
        )}
      </GlassCard>
      <div className="min-h-0">{panel}</div>
    </div>
  );
}

/** "Colour by: Coverage | Price" on the globe panel. */
function ColourBySwitch({ value, onChange, className }: { value: ColourBy; onChange: (v: ColourBy) => void; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("glass-pop flex items-center gap-1 rounded-full py-0.5 pl-3 pr-0.5 text-small", className)} role="radiogroup" aria-label={t("Colour by")}>
      <span className="mr-1 text-fg-3">{t("Colour by")}</span>
      {(
        [
          ["coverage", "Coverage"],
          ["price", "Price"],
        ] as const
      ).map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "rounded-full px-2.5 py-1 font-medium transition-colors duration-[180ms] focus-visible:outline-2 focus-visible:outline-primary",
            value === v ? "bg-surface-3 text-fg shadow-[inset_0_1px_0_var(--highlight),0_0_0_1px_var(--border)]" : "text-fg-2 hover:text-fg",
          )}
        >
          {t(label)}
        </button>
      ))}
    </div>
  );
}

/** Zoom in, zoom out and reset the view; scroll, pinch and drag keep working. */
function ZoomControls({ onZoom, className }: { onZoom: (a: ZoomAction) => void; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("glass-pop flex flex-col items-center gap-0.5 rounded-full p-0.5", className)} role="toolbar" aria-label={t("Globe zoom")} aria-orientation="vertical">
      {(
        [
          ["in", "Zoom in", Plus],
          ["out", "Zoom out", Minus],
          ["reset", "Reset the view", RotateCcw],
        ] as const
      ).map(([action, label, Icon]) => (
        <button
          key={action}
          type="button"
          onClick={() => onZoom(action)}
          aria-label={t(label)}
          title={t(label)}
          className="grid size-8 place-items-center rounded-full text-fg-2 transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon className={action === "reset" ? "size-3.5" : "size-4"} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

/** Coverage: covered vs not covered. Price: Emerald (cheapest) → Amber (most expensive), lowest price per GB. */
function GlobeLegend({ colourBy, min, max, className }: { colourBy: ColourBy; min: number | null; max: number | null; className?: string }) {
  const { t } = useI18n();
  const dot = (colour: string, opacity = 1) => <span aria-hidden="true" className="inline-block size-2 rounded-full" style={{ background: colour, opacity }} />;
  return (
    <div className={cn("glass-pop rounded-control px-3 py-2 text-small", className)} data-legend={colourBy}>
      {colourBy === "coverage" ? (
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            {dot("var(--accent)")}
            {t("Covered")}
          </span>
          <span className="flex items-center gap-1.5 text-fg-2">
            {dot("var(--text-3)", 0.6)}
            {t("No coverage")}
          </span>
        </div>
      ) : (
        <div className="w-44">
          <p className="mb-1 text-fg-2">{t("Lowest price per GB")}</p>
          <div aria-hidden="true" className="h-1.5 rounded-full" style={{ background: "linear-gradient(90deg, var(--accent), var(--warning))" }} />
          <div className="mt-1 flex justify-between text-fg-3 tabular">
            <span>{min !== null ? formatPerGb(min) : "—"}</span>
            <span>{max !== null ? formatPerGb(max) : "—"}</span>
          </div>
        </div>
      )}
      <p className="mt-1.5 text-[11px] text-fg-3">{t("Drag to rotate · scroll or pinch to zoom")}</p>
    </div>
  );
}

function CountryPanel({
  detail,
  loading,
  priceLabel,
  canSell,
  showZones,
  onBack,
}: {
  /** Admin/staff: the Zones section and each plan's zone. */
  showZones: boolean;
  detail: Awaited<ReturnType<typeof catalogueApi.getCoverageCountry>> | undefined;
  loading: boolean;
  priceLabel: string;
  canSell: boolean;
  onBack?: () => void;
}) {
  const { t, country, name } = useI18n();
  return (
    <GlassCard className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto">
      {onBack ? (
        <Button variant="ghost" size="sm" className="-ml-2 self-start" onClick={onBack}>
          <ArrowLeft strokeWidth={1.5} />
          {t("All countries")}
        </Button>
      ) : null}
      {!detail ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-40" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        <>
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <p className="text-[32px] leading-none">{countryFlag(detail.iso2)}</p>
            <h2 className="mt-2 text-title font-semibold">{country(detail.iso2, detail.name)}</h2>
            <p className="text-small text-fg-3">
              {t(detail.networks.length > 1 ? "{n} networks" : "{n} network", { n: detail.networks.length })} · {t("{prices} per GB", { prices: priceLabel })}
            </p>
          </div>
          {!detail.inPlan ? (
            <p className="rounded-control border border-[color-mix(in_oklab,var(--warning)_40%,transparent)] px-3 py-2 text-small text-fg-2" role="note">
              {t("Not in any template: this country has priced networks, but no active package template's zone includes it. Customers can't use it yet.")}
            </p>
          ) : null}
          <section aria-labelledby="plans-here">
            <h3 id="plans-here" className="mb-2 text-body font-semibold">
              {t("Package templates that work here")}
            </h3>
            {detail.plans.length ? (
              <ul className="flex flex-col divide-y divide-border rounded-control border border-border" data-testid="plans-here">
                {detail.plans.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block truncate text-body font-medium">{name(p.name)}</span>
                      <span className="block text-small text-fg-3">
                        {showZones ? `${p.zoneName} · ` : ""}
                        {p.sponsor} · {recurringShort(p.recurring) === "-" ? t("one package") : recurringShort(p.recurring)}
                      </span>
                    </span>
                    <span className="shrink-0 text-small text-fg-2 tabular">
                      {formatPlanData(p.dataBytes)} · {t(p.validityDays === 1 ? "{n} day" : "{n} days", { n: p.validityDays })}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body text-fg-3">{t("No package template covers this country yet.")}</p>
            )}
            {detail.plans.length && canSell ? (
              <Button asChild variant="link" className="mt-2 px-0">
                <Link href={`/esim/sell?country=${detail.iso2}`}>
                  {t("Sell a package for {country}", { country: country(detail.iso2, detail.name) })}
                  <ArrowRight strokeWidth={1.5} />
                </Link>
              </Button>
            ) : null}
          </section>
          <section aria-labelledby="networks-here">
            <h3 id="networks-here" className="mb-2 text-small font-medium text-fg-2">
              {t("Networks")}
            </h3>
            <ul className="flex flex-col divide-y divide-border rounded-control border border-border">
              {detail.networks.map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate text-body">
                      {n.operator}
                      {n.sponsor ? <span className="rounded-full border border-border px-1.5 text-[10px] font-medium leading-4 text-fg-3">{n.sponsor}</span> : null}
                    </p>
                    <NetworkBadges lte={n.lte} fiveG={n.nr} volte={n.volte} className="mt-1" />
                  </div>
                  {n.pricePerMb === null ? (
                    <span
                      className="shrink-0 rounded-full border border-[color-mix(in_oklab,var(--warning)_45%,transparent)] px-2 py-0.5 text-[11px] font-medium text-warning"
                      title={t("The supplier has no price for this network. Usage on it goes to the admin review list; it's never charged at €0.")}
                    >
                      {t("No price")}
                    </span>
                  ) : (
                    <span className="shrink-0 text-body font-medium tabular">{formatPerGb(n.pricePerMb)}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {showZones && detail.zones.length ? (
            <section aria-labelledby="zones-here">
              <h3 id="zones-here" className="mb-2 text-small font-medium text-fg-2">
                {t("Zones")}
              </h3>
              <ul className="flex flex-col gap-1.5" data-testid="zones-here">
                {detail.zones.map((z) => (
                  <li key={z.id}>
                    <Link
                      href={`/esim/zones/${z.id}`}
                      className="flex items-center gap-2 rounded-control px-2 py-1.5 text-small transition-colors hover:bg-surface-3/50 focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <span className="font-medium text-fg">{z.name}</span>
                      {z.demoZone ? <DemoZoneChip /> : null}
                      <span className="text-fg-3">
                        · {t(z.countryCount === 1 ? "{n} country" : "{n} countries", { n: z.countryCount })} ·{" "}
                        {z.planCount ? t(z.planCount === 1 ? "used by {n} template" : "used by {n} templates", { n: z.planCount }) : t("no templates")}
                      </span>
                      <ArrowRight className="ml-auto size-3.5 text-fg-3" strokeWidth={1.5} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </GlassCard>
  );
}
