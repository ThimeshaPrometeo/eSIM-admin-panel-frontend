"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useId, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, ChevronRight, MoveRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { FitPage } from "@/components/platform/fit-page";
import { FIT_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { FilterSelect, SearchInput } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { NetworkBadges } from "@/components/platform/network-badges";
import { EmptyState, PageHeader } from "@/components/platform/primitives";
import { ZoneMoveDialog } from "@/components/platform/zone-move-dialog";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { countryFlag } from "@/lib/platform/coverage";
import { formatMoney, formatPerGb } from "@/lib/platform/money";
import { SPONSORS, type SponsorId } from "@/lib/platform/sponsors";
import type { ZoneRow } from "@/lib/platform/types";
import { filterBuilderNetworks, validateZone, zoneSummary, type BuilderFilters, type ZoneNetworkRow } from "@/lib/platform/zone-builder";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * "Build a zone" (admin), or "Build a new version" of a zone (`?from=<id>`:
 * its networks pre-selected, its sponsor locked). Countries and networks are
 * chosen with their supplier prices visible; a live summary shows what the
 * zone would be. Saving creates the zone; then templates can move to it.
 */
export function ZoneBuilderClient() {
  const { t } = useI18n();
  const { me, rules } = usePermission();
  const canEdit = rules.canEditPlans(me);
  const params = useSearchParams();
  const from = params.get("from");
  // "Build a zone without expensive networks" (zone page): the €/GB limit to start with
  const maxParam = Number(params.get("maxPerGb"));
  const startMax = Number.isFinite(maxParam) && maxParam > 0 ? maxParam : null;
  const fromZone = useResource(() => catalogueApi.getZone(from!), ["builder-from", from], !!from && canEdit);

  if (me && !canEdit)
    return (
      <EmptyState
        illustration="globe"
        title="Only admins build zones"
        description="You can look at every zone and its networks."
        action={
          <Button asChild variant="secondary">
            <Link href="/esim/zones">{t("Back to location zones")}</Link>
          </Button>
        }
      />
    );
  if (from && !fromZone.data)
    return fromZone.error ? (
      <EmptyState illustration="globe" title="Zone not found" description="The zone to build a new version of doesn't exist." action={<Button asChild variant="secondary"><Link href="/esim/zones">{t("Back to location zones")}</Link></Button>} />
    ) : (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-96" />
      </div>
    );
  const z = fromZone.data;
  // with a limit, the zone's networks above it start unchosen (unpriced ones stay, like the filter)
  const keep = (n: { costPerMb: number | null }) => startMax === null || n.costPerMb === null || n.costPerMb * 1024 <= startMax;
  return (
    <Builder
      key={`${z?.id ?? "new"}:${startMax ?? ""}`}
      from={z ? { id: z.id, name: z.name, sponsor: z.sponsor, networkIds: z.networks.filter(keep).map((n) => n.id), dropped: z.networks.filter((n) => !keep(n)).length } : null}
      startMax={startMax}
    />
  );
}

type From = { id: string; name: string; sponsor: SponsorId; networkIds: string[]; dropped: number } | null;

function Builder({ from, startMax }: { from: From; startMax: number | null }) {
  // read here: FitPage provides the fit context only to its children
  const fit = useMediaQuery(FIT_QUERY);
  const id = useId();
  const [sponsor, setSponsor] = useState<SponsorId>(from?.sponsor ?? "SP05");
  const data = useResource(() => catalogueApi.getZoneBuilder(sponsor), ["zone-builder", sponsor]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(from?.networkIds ?? []));
  const [name, setName] = useState(from ? `${from.name} v2` : "");
  const [sampleGb, setSampleGb] = useState("5");
  const [filters, setFilters] = useState<BuilderFilters>({ q: "", tech: null, maxPerGb: startMax, excludeUnpriced: false });
  const [maxText, setMaxText] = useState(startMax === null ? "" : startMax.toFixed(2));
  const [onlySelected, setOnlySelected] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [tried, setTried] = useState(false);
  const [built, setBuilt] = useState<ZoneRow | null>(null);
  const [moving, setMoving] = useState(false);
  const { run, pending } = useAction();
  const { t, country, locale } = useI18n();

  const nets = useMemo(() => data.data?.networks ?? [], [data.data]);
  const byId = useMemo(() => new Map(nets.map((n) => [n.id, n])), [nets]);
  const shown = useMemo(() => filterBuilderNetworks(nets, filters).filter((n) => !onlySelected || selected.has(n.id)), [nets, filters, onlySelected, selected]);
  const groups = useMemo(() => {
    const by = new Map<string, ZoneNetworkRow[]>();
    for (const n of shown) by.set(n.iso2, [...(by.get(n.iso2) ?? []), n]);
    return [...by.entries()].map(([iso2, list]) => ({ iso2, country: list[0]!.country, nets: list })).sort((a, b) => a.country.localeCompare(b.country));
  }, [shown]);
  const chosen = useMemo(() => [...selected].map((x) => byId.get(x)).filter((n): n is ZoneNetworkRow => !!n), [selected, byId]);
  const gb = Number(sampleGb.replace(",", ".")) > 0 ? Number(sampleGb.replace(",", ".")) : 5;
  const summary = zoneSummary(chosen, gb, data.data?.defaultMarkupPercent ?? 25);
  const errors = validateZone({ name, networkIds: [...selected] }, data.data?.takenNames ?? []);

  const set = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const x of ids) {
        if (on) next.add(x);
        else next.delete(x);
      }
      return next;
    });

  const save = async () => {
    setTried(true);
    if (Object.keys(errors).length) return;
    const r = await run(() => catalogueApi.buildZone({ name, sponsor, networkIds: [...selected], fromZoneId: from?.id ?? null }), { success: (z) => t("Zone {name} built", { name: z.name }) });
    if (r.ok) {
      setBuilt(r.result);
      setMoving(true);
    }
  };

  if (built)
    return (
      <FitPage>
        <PageHeader
          title={t("{name} is built", { name: built.name })}
          description={t("{countries} · {networks} · {sponsor}. New packages use it once templates move to it.", {
            countries: t("{n} countries", { n: built.countryCount }),
            networks: t("{n} networks", { n: built.networkCount }),
            sponsor: built.sponsor,
          })}
        />
        <GlassCard className="flex max-w-2xl flex-col gap-4" data-testid="zone-built">
          <p className="flex items-center gap-2 text-body">
            <Check className="size-4 text-accent" strokeWidth={2} /> {t("Supplier zone ID")} <span className="font-mono">{built.supplierZoneId}</span>
          </p>
          <p className="text-body text-fg-2">
            {from ? t("Move the templates on {name} to it. {name} shows as Unused once no template uses it.", { name: from.name }) : t("Move templates of the same sponsor to it from their zones.")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setMoving(true)}>
              <MoveRight strokeWidth={1.75} />
              {t("Move templates to this zone")}
            </Button>
            <Button asChild variant="secondary">
              <Link href={`/esim/zones/${built.id}`}>{t("Open the zone")}</Link>
            </Button>
          </div>
        </GlassCard>
        <ZoneMoveDialog open={moving} onOpenChange={setMoving} zone={built} source={from ? "built-from" : "pick"} />
      </FitPage>
    );

  return (
    <FitPage>
      <Button asChild variant="ghost" size="sm" className="-ml-2 self-start">
        <Link href={from ? `/esim/zones/${from.id}` : "/esim/zones"}>
          <ArrowLeft strokeWidth={1.5} />
          {from ? from.name : t("Location zones")}
        </Link>
      </Button>
      <PageHeader
        title={from ? t("Build a new version of {name}", { name: from.name }) : "Build a zone"}
        description={
          from
            ? startMax !== null
              ? t(
                  from.dropped === 1
                    ? "Starts with {name}'s networks up to {max}/GB ({n} more expensive network left out), so data on this zone costs less at its dearest. Zones aren't changed in place: this builds a new zone, then you can move templates to it."
                    : "Starts with {name}'s networks up to {max}/GB ({n} more expensive networks left out), so data on this zone costs less at its dearest. Zones aren't changed in place: this builds a new zone, then you can move templates to it.",
                  { name: from.name, max: formatMoney(startMax), n: from.dropped },
                )
              : t("Starts with {name}'s networks. Zones aren't changed in place: this builds a new zone, then you can move templates to it.", { name: from.name })
            : "Choose countries and networks with their supplier prices in view. Usage is charged per MB at the network used, so dear networks make credit run out faster."
        }
      />
      <div className={cn("grid gap-4 lg:grid-cols-[1fr_340px]", fit && "min-h-0 flex-1")}>
        <section className={cn("glass-card flex flex-col !p-0", fit && "min-h-0")} aria-label={t("Networks to choose from")}>
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <FilterSelect
              label="Sponsor"
              value={sponsor}
              onChange={(v) => {
                if (!v || v === sponsor) return;
                setSponsor(v);
                setSelected(new Set());
              }}
              options={SPONSORS.map((s) => ({ value: s.id, label: `${s.id}${s.demoPrices ? ` ${t("(demo prices)")}` : ""}`, disabled: !!from && s.id !== from.sponsor }))}
              className="sm:w-44"
            />
            <SearchInput value={filters.q ?? ""} onChange={(q) => setFilters((f) => ({ ...f, q }))} placeholder="Country or operator" className="sm:w-56" />
            <FilterSelect label="Technology" value={filters.tech ?? null} onChange={(tech) => setFilters((f) => ({ ...f, tech }))} all="Any technology" options={[{ value: "4g", label: "4G" }, { value: "5g", label: "5G" }]} className="sm:w-40" />
            <label className="flex items-center gap-1.5 text-small text-fg-2">
              {t("Exclude above €")}
              <Input
                aria-label="Exclude networks above this price per GB"
                inputMode="decimal"
                value={maxText}
                onChange={(e) => {
                  const text = e.target.value.replace(/[^\d.,]/g, "");
                  setMaxText(text);
                  const v = Number(text.replace(",", "."));
                  setFilters((f) => ({ ...f, maxPerGb: text && v > 0 ? v : null }));
                }}
                placeholder="—"
                className="h-8 w-16"
              />
              /GB
            </label>
            <label className="flex items-center gap-2 text-small font-medium text-fg-2">
              <Switch checked={!!filters.excludeUnpriced} onCheckedChange={(on) => setFilters((f) => ({ ...f, excludeUnpriced: on }))} aria-label={t("Exclude networks without price")} />
              {t("Exclude without price")}
            </label>
            <label className="flex items-center gap-2 text-small font-medium text-fg-2">
              <Switch checked={onlySelected} onCheckedChange={setOnlySelected} aria-label={t("Show only chosen networks")} />
              {t("Only chosen")}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-small text-fg-3">
            {t("{networks} in {countries} shown", {
              networks: t(shown.length === 1 ? "{n} network" : "{n} networks", { n: shown.length }),
              countries: t(groups.length === 1 ? "{n} country" : "{n} countries", { n: groups.length }),
            })}
            <Button variant="ghost" size="sm" className="ml-auto" disabled={!shown.length} onClick={() => set(shown.map((n) => n.id), true)}>
              Choose all shown
            </Button>
            <Button variant="ghost" size="sm" disabled={!shown.some((n) => selected.has(n.id))} onClick={() => set(shown.map((n) => n.id), false)}>
              Remove all shown
            </Button>
          </div>
          <div className={cn("overflow-auto", fit ? "min-h-0 flex-1" : "max-h-[70dvh]")} data-testid="builder-networks">
            {!data.data ? (
              <div className="flex flex-col gap-2 p-3">
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-9" />
                ))}
              </div>
            ) : !groups.length ? (
              <EmptyState illustration="signal" title="No networks match" description="Loosen the filters to see more networks." />
            ) : (
              <table className="w-full min-w-[640px] text-body" aria-label={t("Countries and networks")}>
                <thead className="sticky top-0 z-10 bg-[var(--surface-1)] text-left text-small text-fg-3 backdrop-blur">
                  <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                    <th className="w-8" />
                    <th>{t("Country / operator")}</th>
                    <th>TADIG</th>
                    <th>{t("Technology")}</th>
                    <th className="text-right">{t("Supplier €/GB")}</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => {
                    const ids = g.nets.map((n) => n.id);
                    const n = ids.filter((x) => selected.has(x)).length;
                    const state = n === 0 ? false : n === ids.length ? true : "indeterminate";
                    const isOpen = open.has(g.iso2) || !!filters.q?.trim();
                    const priced = g.nets.filter((x) => x.costPerMb !== null).map((x) => x.costPerMb!);
                    return (
                      <Fragment key={g.iso2}>
                        <tr className="border-t border-border bg-surface-2/40 [&>td]:px-3 [&>td]:py-1.5" data-country={g.iso2}>
                          <td>
                            <Checkbox checked={state} onCheckedChange={(c) => set(ids, c === true)} aria-label={t("Choose all networks in {country}", { country: country(g.iso2, g.country) })} />
                          </td>
                          <td colSpan={3}>
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() => setOpen((s) => (s.has(g.iso2) ? new Set([...s].filter((x) => x !== g.iso2)) : new Set(s).add(g.iso2)))}
                              className="flex items-center gap-2 font-medium focus-visible:outline-2 focus-visible:outline-primary"
                            >
                              <ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} strokeWidth={1.75} />
                              {countryFlag(g.iso2)} {country(g.iso2, g.country)}
                              <span className="font-normal text-fg-3">
                                · {n ? t("{n} of {total} networks", { n, total: ids.length }) : t(ids.length === 1 ? "{n} network" : "{n} networks", { n: ids.length })}
                              </span>
                            </button>
                          </td>
                          <td className="text-right tabular text-fg-2">{priced.length ? `${formatPerGb(Math.min(...priced))}${priced.length > 1 ? `–${formatPerGb(Math.max(...priced))}` : ""}` : t("No price")}</td>
                        </tr>
                        {isOpen
                          ? g.nets.map((x) => (
                              <tr key={x.id} className="border-t border-border/50 [&>td]:px-3 [&>td]:py-1.5" data-network={x.operator}>
                                <td className="pl-6">
                                  <Checkbox checked={selected.has(x.id)} onCheckedChange={(c) => set([x.id], c === true)} aria-label={t("Choose {operator} ({country})", { operator: x.operator, country: country(x.iso2, x.country) })} />
                                </td>
                                <td className="pl-10">{x.operator}</td>
                                <td className="font-mono text-small">{x.tadigs.join(", ")}</td>
                                <td>
                                  <NetworkBadges lte={x.lte} fiveG={x.nr} volte={x.volte} />
                                </td>
                                <td className="text-right tabular">{x.costPerMb === null ? <span className="text-warning">{t("No price")}</span> : formatPerGb(x.costPerMb)}</td>
                              </tr>
                            ))
                          : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <GlassCard className={cn("flex flex-col gap-4", fit && "min-h-0 overflow-y-auto")} data-testid="builder-summary">
          <Field id={`${id}-name`} label="Zone name" error={tried ? errors.name : undefined}>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Italy no TIM" aria-invalid={tried && !!errors.name} />
          </Field>
          <div>
            <h2 className="text-small font-medium text-fg-2">{t("This zone")}</h2>
            <dl className="mt-2 grid grid-cols-3 gap-2">
              <div>
                <dt className="text-small text-fg-3">{t("Countries")}</dt>
                <dd className="text-section font-semibold tabular" data-testid="summary-countries">
                  {summary.countries}
                </dd>
              </div>
              <div>
                <dt className="text-small text-fg-3">{t("Networks")}</dt>
                <dd className="text-section font-semibold tabular" data-testid="summary-networks">
                  {summary.networks}
                </dd>
              </div>
              <div>
                <dt className="text-small text-fg-3">{t("No price")}</dt>
                <dd className={cn("text-section font-semibold tabular", summary.unpriced ? "text-warning" : undefined)}>{summary.unpriced}</dd>
              </div>
            </dl>
            {tried && errors.networks ? <p className="mt-1 text-small text-danger">{errors.networks}</p> : null}
          </div>
          <div>
            <h3 className="text-small font-medium text-fg-2">{t("Supplier price per GB")}</h3>
            {summary.stats ? (
              <p className="mt-1 text-body tabular" data-testid="summary-range">
                {formatPerGb(summary.stats.min / 1024)}–{formatPerGb(summary.stats.max / 1024)} <span className="text-fg-3">· {t("median {price}", { price: formatPerGb(summary.stats.median / 1024) })}</span>
              </p>
            ) : (
              <p className="mt-1 text-body text-fg-3">{t("Choose priced networks to see the range.")}</p>
            )}
            {summary.stats && summary.stats.spread > 3 ? (
              <p className="mt-1 flex items-start gap-1.5 text-small text-fg-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" strokeWidth={1.75} />
                {t("The most expensive network costs {n} times the cheapest; data used there costs that much more.", { n: summary.stats.spread.toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) })}
              </p>
            ) : null}
          </div>
          <div>
            <h3 className="flex items-center gap-2 text-small font-medium text-fg-2">
              {t("Typical cost of a")}
              <Input aria-label="Sample data amount in GB" inputMode="decimal" value={sampleGb} onChange={(e) => setSampleGb(e.target.value.replace(/[^\d.,]/g, ""))} className="h-7 w-14" />
              {t("GB package")}
            </h3>
            <p className="mt-1 text-section font-semibold tabular" data-testid="summary-typical">
              {summary.sampleTypical === null ? "—" : formatMoney(summary.sampleTypical)}
            </p>
            <p className="text-small text-fg-3">{t("What a reseller pays at the default markup ({n}%) on the median network, from their credit.", { n: data.data?.defaultMarkupPercent ?? 25 })}</p>
          </div>
          {summary.unpriced ? <p className="text-small text-fg-3">{t("Usage on networks without a price goes to the admin review list and is never charged at €0.")}</p> : null}
          <div className="mt-auto flex flex-col gap-2 border-t border-border pt-3">
            <Button disabled={pending || !data.data} onClick={save}>
              {t(from ? "Build the new version" : "Build zone")}
            </Button>
            <p className="text-small text-fg-3">{t("Zones can't be renamed or deleted here (only in the supplier portal). Templates move to it in the next step.")}</p>
          </div>
        </GlassCard>
      </div>
    </FitPage>
  );
}
