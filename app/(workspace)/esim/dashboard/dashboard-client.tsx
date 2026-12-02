"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ChartFill } from "@/components/platform/charts/chart-kit";
import { colorMap, DonutBody, type DonutSlice } from "@/components/platform/charts/donut-card";
import { OVERVIEW_SYNC_ID, TrendChart, trendInsight, type TrendRow } from "@/components/platform/charts/overview-chart";
import { LiveGlobeCard, type Spotlight } from "@/components/platform/live-globe-card";
import { TopEsimsList, type TopEsimItem } from "@/components/platform/top-esims-list";
import {
  AttentionList,
  defaultFilters,
  eur0,
  eur2,
  eurK,
  eurUpTo,
  gb,
  KpiTile,
  MiniTable,
  NetworksRankCard,
  num,
  OverviewFilterBar,
  pct,
  Seg,
  SupplyTile,
  TabbedCard,
  TopCountriesCard,
  TrendText,
  type Col,
  type OverviewFilters,
} from "@/components/platform/overview-view";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatform } from "@/contexts/platform-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useResource } from "@/hooks/use-resource";
import { overviewApi } from "@/lib/api/overview";
import { addDays, formatAxisDate } from "@/lib/platform/dates";
import type { OverviewQuery, ResellerOverview, TenantOverview } from "@/lib/platform/types";
import { useI18n, type T } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { CreditBanner } from "@/components/platform/credit-banner";
import { daysLeftShort } from "@/lib/platform/credit";

const GB = 1024 ** 3;
/** The dashboard refreshes itself quietly while it's on screen (the live feed and figures). */
const REFRESH_MS = 60_000;

/** A bucket ("2026-11-23", "2026-11" or "2026") as a date range. */
function bucketRange(bucket: string): [string, string] {
  if (bucket.length === 10) return [bucket, bucket];
  if (bucket.length === 7) {
    const next = bucket.slice(5) === "12" ? `${Number(bucket.slice(0, 4)) + 1}-01-01` : `${bucket.slice(0, 5)}${String(Number(bucket.slice(5)) + 1).padStart(2, "0")}-01`;
    return [`${bucket}-01`, addDays(next, -1)];
  }
  return [`${bucket}-01-01`, `${bucket}-12-31`];
}
const axisLabel = (bucket: string, g: OverviewQuery["granularity"], locale: string) => formatAxisDate(bucket.length === 4 ? `${bucket}-01-01` : bucket.length === 7 ? `${bucket}-01` : bucket, g, "UTC", locale);
const days = (t: T, n: number | null) => (n === null ? "" : n >= 365 ? t("1 yr+") : t("~{n} days", { n: Math.floor(n) }));
const qs = (o: Record<string, string | null | undefined>) => new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();
// axis ticks keep decimals for small numbers, so a narrow range never shows the same label twice
const tickDigits = (n: number) => (Math.abs(n) < 1 ? 2 : Math.abs(n) < 10 ? 1 : 0);
const axisEur = (n: number) => (Math.abs(n) >= 1000 ? eurK(n) : eurUpTo(n, tickDigits(n)));
const axisGb = (n: number) => (n >= 1000 ? `${num(n / 1024, 1)} TB` : `${num(n, tickDigits(n))} GB`);
const gbOf = (n: number) => (n >= 1000 ? `${num(n / 1024, 2)} TB` : `${num(n, n < 10 ? 2 : 1)} GB`);
/** Money on a Top eSIMs row: cents below €100, whole euros above. */
const eurMoney = (n: number) => (Math.abs(n) < 100 ? eur2(n) : eur0(n));
/** "€9.5k" / "9,5k €" for notes. */
const eurShort = (n: number) => (Math.abs(n) >= 1000 ? eurK(n) : eur0(n));
/** "Maroc Telecom (IAM)" → "Maroc Telecom", "Vodafone Italy" → "Vodafone": the country is on the row's code chip. */
const shortOperator = (operator: string, country: string) => operator.replace(new RegExp(`\\s*${country}.*$`), "").replace(/\s*\([^)]*\)\s*$/, "") || operator;
/** A country's name in the interface language: ours first in English, else the browser's (any country on the globe). */
const countryName = (country: (iso2: string, fallback?: string) => string, names: Map<string, string>, iso2: string) => country(iso2, names.get(iso2));

/**
 * Dashboard (spec 8.1; simplified 2026-11): five tiles, then the live globe,
 * one chart (Revenue | Data) and Needs attention side by side, then top
 * countries, networks and Top eSIMs | Package mix (tabs). Clicking a country (globe or list) focuses every
 * card on it. Resellers and assistants see their own scope at their price;
 * never Yesim cost or profit. One screen on desktop (1440×900, 1366×768).
 */
export function DashboardClient() {
  const { me } = usePlatform();
  const { t } = useI18n();
  const tenant = me?.role === "admin" || me?.role === "staff";
  const [f, setF] = useState<OverviewFilters>(defaultFilters);
  const q: OverviewQuery = {
    from: f.period.from,
    to: f.period.to,
    granularity: f.period.granularity === "year" ? "month" : f.period.granularity,
    compare: f.compare,
    resellerId: tenant ? f.resellerId : null,
    iso2: f.iso2,
    networkId: f.networkId,
    planId: f.planId,
  };
  // refreshed quietly every minute; a filter change keeps the current figures (dimmed) until the new ones arrive
  const { data, stale } = useResource(() => overviewApi.getOverview(q), [JSON.stringify(q)], true, { pollMs: REFRESH_MS, keepPrevious: true });
  // same breakpoint as the "fit" variant: desktop pages fit the screen
  const fit = useMediaQuery("(min-width: 1024px) and (min-height: 640px)");
  /** Focus every card on a country (null = all countries again). */
  const focus = useCallback((iso2: string | null) => setF((x) => ({ ...x, iso2, networkId: null })), []);

  const body =
    data?.scope === "reseller" || (!data && !tenant) ? (
      <ResellerDashboard data={data?.scope === "reseller" ? data : null} q={q} fit={fit} stale={stale} focus={focus} />
    ) : (
      <TenantDashboard data={data?.scope === "tenant" ? data : null} q={q} fit={fit} stale={stale} focus={focus} />
    );
  return (
    <div className={cn("flex flex-col gap-2.5", fit ? "h-[calc(100dvh-104px)] min-h-[560px]" : "pb-6")}>
      <h1 className="sr-only">{t("Dashboard")}</h1>
      <OverviewFilterBar value={f} onChange={setF} options={data?.options ?? null} tenant={tenant} />
      {body}
    </div>
  );
}

/**
 * The plan mix donut: the five plans ranked first by `rankBy` (the period's main measure)
 * plus "Other". Colours follow the plan, fixed by that ranking, so switching the
 * measure moves the slices without repainting them.
 */
function planMix<P extends { id: string; name: string }>(plans: P[], value: (p: P) => number, rankBy: (p: P) => number, otherLabel: string, nameOf: (n: string) => string): { slices: DonutSlice[]; colorOf: (k: string) => string } {
  const ranked = plans.filter((p) => rankBy(p) > 0 || value(p) > 0).sort((a, b) => rankBy(b) - rankBy(a) || value(b) - value(a));
  const top = ranked.slice(0, 5);
  const colors = colorMap(top.map((p) => p.id));
  const other = ranked.slice(5).reduce((a, p) => a + value(p), 0);
  const slices: DonutSlice[] = top.filter((p) => value(p) > 0).map((p) => ({ key: p.id, label: nameOf(p.name), value: value(p) }));
  if (other > 0) slices.push({ key: "other", label: otherLabel, value: other });
  return { slices, colorOf: (k) => colors.get(k) ?? "var(--series-other)" };
}

type Shared = { q: OverviewQuery; fit: boolean; stale: boolean; focus: (iso2: string | null) => void };

/**
 * Tiles, then [globe | chart | attention], then [countries | networks | Top eSIMs · Package mix];
 * the bottom row gives its wide column to Top eSIMs (its rows carry the most). Dims while a filter change loads.
 */
function Layout({ fit, stale, kpis, main, bottom }: { fit: boolean; stale: boolean; kpis: ReactNode; main: [ReactNode, ReactNode, ReactNode]; bottom: [ReactNode, ReactNode, ReactNode] }) {
  const dim = cn("transition-opacity duration-200", stale && "opacity-60");
  if (!fit)
    return (
      <div className={cn("flex flex-col gap-3", dim)} aria-busy={stale || undefined}>
        {kpis}
        {[...main, ...bottom].map((n, i) => (
          <div key={i} className="h-[320px] min-w-0">
            {n}
          </div>
        ))}
      </div>
    );
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-2.5", dim)} aria-busy={stale || undefined}>
      {kpis}
      <div className="grid min-h-0 flex-[1.3] grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] gap-2.5">
        {main.map((n, i) => (
          <div key={i} className="min-h-0 min-w-0">
            {n}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)] gap-2.5">
        {bottom.map((n, i) => (
          <div key={i} className="min-h-0 min-w-0">
            {n}
          </div>
        ))}
      </div>
    </div>
  );
}

const loadingCard = <Skeleton className="h-full min-h-[200px] rounded-card" />;

function ViewAll({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="whitespace-nowrap rounded text-small font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary" data-testid="top-esims-all">
      {label}
    </Link>
  );
}

/** A stable empty list (a new `[]` on every render would look like new data). */
const NONE: never[] = [];

/** Keeps the world view (all countries) while a country is in focus, so the globe and list can switch. */
function useWorld<T>(value: T, focused: string | null, stale: boolean) {
  const [world, setWorld] = useState(value);
  if (!focused && !stale && value !== world) setWorld(value);
  return focused ? world : value;
}

// ------------------------------------------------------------------- admin

function TenantDashboard({ data, q, fit, stale, focus }: Shared & { data: TenantOverview | null }) {
  const router = useRouter();
  const { t, lang, locale, country, name } = useI18n();
  const money = data?.money ?? true;
  const [measure, setMeasure] = useState<"revenue" | "data">("revenue");
  const [countryMetric, setCountryMetric] = useState<"revenue" | "bytes">("revenue");
  const [networkMetric, setNetworkMetric] = useState<"bytes" | "cost" | "profit">("bytes");
  const [tab, setTab] = useState<"attention" | "plans" | "resellers">("attention");
  const [planMetric, setPlanMetric] = useState<"revenue" | "sold">("revenue");
  const [bottomTab, setBottomTab] = useState<"top" | "mix">("top");
  const [topMetric, setTopMetric] = useState<"data" | "money">("data");
  const cm = money ? countryMetric : "bytes";
  const nm = money ? networkMetric : "bytes";
  const chartMeasure = money ? measure : "data";
  const k = data?.kpis;
  const reseller = q.resellerId ?? null;
  const focused = q.iso2 ?? null;
  const per = q.granularity;
  const series = useMemo(() => data?.series ?? [], [data?.series]);

  // ---- the chart: revenue as Yesim cost + profit, or data used
  const rows: TrendRow[] = useMemo(
    () =>
      series.map((b): TrendRow =>
        chartMeasure === "data"
          ? { bucket: b.bucket, label: axisLabel(b.bucket, per, locale), estimated: b.estimated, total: b.bytes / GB, data: b.bytes / GB }
          : { bucket: b.bucket, label: axisLabel(b.bucket, per, locale), estimated: b.estimated, total: b.revenue, cost: b.cost, profit: Math.max(0, b.profit), realProfit: b.profit, previous: b.previousRevenue ?? -1 },
      ),
    [series, per, chartMeasure, locale],
  );
  const insight = useMemo(() => trendInsight(rows, chartMeasure === "data" ? gbOf : eur0, per, lang), [rows, chartMeasure, per, lang]);
  const openDay = (bucket: string) => {
    const [from, to] = bucketRange(bucket);
    router.push(chartMeasure === "revenue" ? `/esim/profit?${qs({ from, to, reseller })}` : `/esim/usage?${qs({ from, to, reseller, country: focused })}`);
  };

  // ---- countries: the world ranking stays while a country is in focus
  const names = useMemo(() => new Map([...(data?.options.countries ?? []).map((c) => [c.iso2, c.name] as const), ...(data?.countries ?? []).map((c) => [c.iso2, c.name] as const)]), [data?.options.countries, data?.countries]);
  const worldCountries = useWorld(data?.countries ?? NONE, focused, stale);
  const countries = useMemo(() => [...worldCountries].sort((a, b) => (cm === "bytes" ? b.bytes - a.bytes : b.revenue - a.revenue)), [worldCountries, cm]);
  const glow = useMemo(() => Object.fromEntries(countries.map((c) => [c.iso2, cm === "bytes" ? c.bytes : c.revenue])), [countries, cm]);
  const openUsage = (o: Record<string, string | null | undefined>) => `/esim/usage?${qs({ from: q.from, to: q.to, reseller, country: focused, ...o })}`;

  const networks = useMemo(() => [...(data?.networks ?? [])].sort((a, b) => (nm === "bytes" ? b.bytes - a.bytes : b[nm] - a[nm])), [data?.networks, nm]);

  const spotlight: Spotlight | null =
    focused && k && !stale
      ? {
          iso2: focused,
          name: countryName(country, names, focused),
          stats: money
            ? [
                { label: t("Revenue"), value: eur0(k.revenue.value) },
                { label: t("Profit"), value: `${eur0(k.profit.value)} · ${Math.round(k.marginPercent.value)}%`, tone: "good" },
                { label: t("Data used"), value: gb(k.bytes.value) },
                { label: t("Active eSIMs"), value: k.activeEsims.value.toLocaleString(locale) },
              ]
            : [
                { label: t("Data used"), value: gb(k.bytes.value) },
                { label: t("Active eSIMs"), value: k.activeEsims.value.toLocaleString(locale) },
              ],
          href: openUsage({}),
        }
      : null;

  const est = k?.estimated;
  const kpis = (
    <div className={cn("grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-3", money ? "lg:grid-cols-5" : "lg:grid-cols-3")}>
      {money ? (
        <>
          <KpiTile
            label={t("Revenue")}
            value={k ? eur0(k.revenue.value) : ""}
            trend={k?.revenue}
            note={est && est.revenue > 0 ? t("incl. {amount} est.", { amount: eurShort(est.revenue) }) : undefined}
            loading={!k}
            title={k ? `${t("Reseller charges and direct sales.")}${est && est.revenue > 0 ? t(" {amount} is estimated (provisional prices until tonight's report).", { amount: eur0(est.revenue) }) : ""}${k.revenue.previous != null ? t(" Previous period {amount}.", { amount: eur0(k.revenue.previous) }) : ""}` : undefined}
          />
          <KpiTile
            label={t("Profit")}
            value={k ? eur0(k.profit.value) : ""}
            note={k ? t("{n}% margin", { n: num(k.marginPercent.value, k.marginPercent.value >= 10 ? 0 : 1) }) : undefined}
            trend={k?.profit}
            loading={!k}
            title={k ? `${t("Revenue {revenue} − Yesim cost {cost} (margin {margin}).", { revenue: eur0(k.revenue.value), cost: eur0(k.cost.value), margin: pct(k.marginPercent.value) })}${est && est.profit !== 0 ? t(" {amount} of it is estimated.", { amount: eur0(est.profit) }) : ""}` : undefined}
          />
        </>
      ) : null}
      <KpiTile label={t("Data used")} value={k ? gb(k.bytes.value) : ""} trend={k?.bytes} loading={!k} />
      <KpiTile label={t("Active eSIMs")} value={k ? k.activeEsims.value.toLocaleString(locale) : ""} trend={k?.activeEsims} loading={!k} title={t("eSIMs that used data in the period")} />
      <SupplyTile
        loading={!k}
        lines={
          k
            ? [
                ...(money
                  ? [
                      {
                        label: t("Yesim balance"),
                        value: eur0(k.supplier.balance),
                        note: days(t, k.supplier.runwayDays),
                        level: k.supplier.level,
                        href: "/esim/yesim",
                        title: t("Lasts about {days} days at the average Yesim cost of the last 7 days ({amount} a day). Amber below {warn} days, red below {critical}.", { days: Math.floor(k.supplier.runwayDays ?? 0), amount: eur0(k.supplier.avgDailyCost), warn: k.supplier.warnDays, critical: k.supplier.criticalDays }),
                      },
                    ]
                  : []),
                {
                  label: t("Free eSIMs"),
                  value: String(k.stock.free),
                  note: days(t, k.stock.daysLeft),
                  level: k.stock.level,
                  href: "/esim/inventory",
                  title: t("About {n} eSIMs sold a day (last 30 days, as on Inventory). Amber below {warn} days, red below {critical}.", { n: num(k.stock.avgDailySales, 1), warn: k.stock.warnDays, critical: k.stock.criticalDays }),
                },
              ]
            : []
        }
      />
    </div>
  );

  const globe = (
    <LiveGlobeCard
      values={glow}
      format={cm === "bytes" ? gb : eur0}
      nameOf={(iso) => countryName(country, names, iso)}
      live={data?.live ?? null}
      signals={data?.signalCountries ?? NONE}
      generatedAt={data?.generatedAt ?? null}
      selected={focused}
      onSelect={focus}
      spotlight={spotlight}
      className="h-full"
    />
  );
  const chart = data ? (
    <ChartFill>
      <TrendChart
        title={t(chartMeasure === "data" ? "Data used" : "Revenue")}
        insight={insight.text}
        data={rows}
        segments={
          chartMeasure === "data"
            ? [{ key: "data", label: t("Data used"), color: "var(--primary)" }]
            : [
                { key: "cost", label: t("Yesim cost"), color: "var(--neutral)" },
                { key: "profit", label: t("Profit"), color: "var(--accent)" },
              ]
        }
        axisFormat={chartMeasure === "data" ? axisGb : axisEur}
        overflowFormat={chartMeasure === "data" ? axisGb : eurShort}
        average={insight.average}
        syncId={OVERVIEW_SYNC_ID}
        onSelect={openDay}
        selectHint={t(chartMeasure === "revenue" ? "Click to open it in Profit and costs" : "Click to open its usage")}
        switcher={money ? { value: measure, onChange: (v) => setMeasure(v as "revenue" | "data"), options: [["revenue", t("Revenue")], ["data", t("Data")]] as const } : undefined}
        tooltipRows={(r) => {
          if (chartMeasure === "data") return [{ label: t("Data used"), value: gbOf(r.total), color: "var(--primary)", strong: true }];
          const revenue = r.total;
          const profit = Number(r.realProfit);
          const prev = Number(r.previous);
          return [
            { label: t("Revenue"), value: eur2(revenue), strong: true },
            { label: t("Yesim cost"), value: eur2(Number(r.cost)), color: "var(--neutral)" },
            { label: t("Profit"), value: `${eur2(profit)} · ${revenue > 0 ? Math.round((profit / revenue) * 100) : 0}%`, color: "var(--accent)" },
            ...(q.compare && prev >= 0 ? [{ label: t("Revenue, previous period"), value: eur2(prev) }] : []),
          ];
        }}
      />
    </ChartFill>
  ) : (
    loadingCard
  );

  const resellerCols: Col<TenantOverview["resellers"][number]>[] = [
    { key: "name", header: t("Reseller"), align: "left", className: "w-[40%]", cell: (r) => <span title={t(r.name)}>{t(r.name)}</span> },
    {
      key: "rev",
      header: t("Revenue"),
      className: "w-[32%]",
      cell: (r) => (
        <>
          {eur0(r.revenue)} <span className="text-[11px]">{r.trend !== null ? <TrendText value={r.trend} /> : null}</span>
        </>
      ),
    },
    {
      key: "wallet",
      header: t("Credit"),
      cell: (r) =>
        r.outstanding ? (
          <span className="text-danger" title={t("Outstanding {amount}", { amount: eur0(r.outstanding) })}>
            −{eur0(r.outstanding)}
          </span>
        ) : r.credit !== null ? (
          r.credit < 100 ? eur2(r.credit) : eur0(r.credit)
        ) : (
          "–"
        ),
    },
  ];
  const planCols: Col<TenantOverview["plans"][number]>[] = [
    { key: "name", header: t("Package template"), align: "left", className: "w-[44%]", cell: (p) => name(p.name) },
    { key: "sold", header: t("Sold"), cell: (p) => p.sold },
    ...(money ? [{ key: "rev", header: t("Revenue"), cell: (p: TenantOverview["plans"][number]) => eur0(p.revenue) }] : [{ key: "active", header: t("Active"), cell: (p: TenantOverview["plans"][number]) => p.active }]),
  ];
  const attention = data?.attention ?? [];
  const details = (
    <TabbedCard
      tabs={[{ key: "attention", label: t("Needs attention"), badge: attention.length, tone: "warning" }, { key: "plans", label: t("Templates") }, ...(money ? [{ key: "resellers" as const, label: t("Resellers") }] : [])]}
      value={tab}
      onChange={setTab}
      className="h-full"
    >
      {!data ? (
        <Skeleton className="h-full" />
      ) : tab === "attention" ? (
        <AttentionList items={attention} />
      ) : tab === "resellers" && money ? (
        <MiniTable rows={data.resellers} cols={resellerCols} rowKey={(r) => r.id} caption={t("Resellers by revenue")} empty={t("No resellers in this scope")} />
      ) : (
        <MiniTable rows={data.plans} cols={planCols} rowKey={(p) => p.id} caption={t("Package templates sold and used")} empty={t("No packages sold or used in this period")} />
      )}
    </TabbedCard>
  );

  const topCountries = (
    <TopCountriesCard
      title={t(focused ? "Top countries · click one to switch" : "Top countries")}
      metric={cm}
      onMetric={setCountryMetric}
      metrics={money ? ([["revenue", t("Revenue")], ["bytes", t("Data")]] as const) : ([["bytes", t("Data")]] as const)}
      rows={countries.map((c) => ({ iso2: c.iso2, name: country(c.iso2, c.name), value: cm === "bytes" ? c.bytes : c.revenue, display: cm === "bytes" ? gb(c.bytes) : eur0(c.revenue) }))}
      selected={focused}
      onSelect={focus}
      onOpen={(iso2) => router.push(openUsage({ country: iso2 }))}
      loading={!data}
      className="h-full"
    />
  );
  const networksCard = (
    <NetworksRankCard
      metric={nm}
      onMetric={setNetworkMetric}
      metrics={money ? ([["bytes", t("Data")], ["cost", t("Cost")], ["profit", t("Profit")]] as const) : ([["bytes", t("Data")]] as const)}
      rows={networks.map((n) => ({ id: n.id, label: shortOperator(n.operator, n.country), code: n.iso2, value: nm === "bytes" ? n.bytes : n[nm], display: nm === "bytes" ? gb(n.bytes) : eur0(n[nm]), href: openUsage({ network: n.id }) }))}
      moreHref={openUsage({})}
      loading={!data}
      className="h-full"
    />
  );

  const pm = money ? planMetric : "sold";
  const mix = planMix(data?.plans ?? [], (p) => (pm === "sold" ? p.sold : p.revenue), (p) => (money ? p.revenue : p.sold), t("Other templates"), name);
  // ---- Top eSIMs: by data or by Yesim cost (money only); "View all" opens Usage sorted the same way
  const tm = money ? topMetric : "data";
  const top = data?.topEsims;
  const topRows: TopEsimItem[] = useMemo(
    () =>
      ((tm === "data" ? top?.byData : top?.byMoney) ?? []).map((r) => ({
        ...r,
        money: money ? r.cost : null,
        moneyTip: `${t("Yesim cost {cost} · revenue {revenue} · profit {profit}", { cost: eur2(r.cost), revenue: eur2(r.revenue ?? 0), profit: eur2(r.profit ?? 0) })}${r.estimated ? ` ${t("Includes estimated charges.")}` : ""}`,
      })),
    [top, tm, money, t],
  );
  const bottomCard = (
    <TabbedCard
      tabs={[{ key: "top", label: t("Top eSIMs") }, { key: "mix", label: t("Package mix") }]}
      value={bottomTab}
      onChange={setBottomTab}
      action={
        bottomTab === "top" ? (
          <>
            {money ? <Seg label={t("Rank eSIMs by")} value={topMetric} onChange={setTopMetric} options={[["data", t("Data")], ["money", t("Cost")]] as const} /> : null}
            <ViewAll href={openUsage({ network: q.networkId, plan: q.planId, sort: tm === "data" ? "data" : "cost" })} label={t("View all")} />
          </>
        ) : money ? (
          <Seg label={t("Package mix measure")} value={planMetric} onChange={setPlanMetric} options={[["revenue", t("Revenue")], ["sold", t("Sold")]] as const} />
        ) : undefined
      }
      className="h-full"
    >
      {!data ? (
        <Skeleton className="h-full" />
      ) : bottomTab === "top" ? (
        <TopEsimsList rows={topRows} metric={tm} moneyLabel={money ? t("Cost") : null} formatMoney={eurMoney} unusualMultiple={data.topEsims.unusualMultiple} canSeeSettings empty={t("No usage in this period")} />
      ) : (
        <DonutBody
          title={t("Package mix")}
          slices={mix.slices}
          colorOf={mix.colorOf}
          format={pm === "sold" ? (v) => num(Math.round(v)) : eur0}
          totalLabel={t(pm === "sold" ? "packages sold" : "revenue")}
          empty={t("No packages sold or used in this period")}
        />
      )}
    </TabbedCard>
  );

  return <Layout fit={fit} stale={stale} kpis={kpis} main={[globe, chart, details]} bottom={[topCountries, networksCard, bottomCard]} />;
}

// ---------------------------------------------------------------- reseller

function ResellerDashboard({ data, q, fit, stale, focus }: Shared & { data: ResellerOverview | null }) {
  const router = useRouter();
  const { t, lang, locale, country, name } = useI18n();
  const [measure, setMeasure] = useState<"spend" | "data">("spend");
  const [countryMetric, setCountryMetric] = useState<"spend" | "bytes">("spend");
  const [planMetric, setPlanMetric] = useState<"spend" | "sold">("spend");
  const [networkMetric, setNetworkMetric] = useState<"bytes" | "spend">("bytes");
  const [tab, setTab] = useState<"attention" | "plans" | "customers">("attention");
  const [bottomTab, setBottomTab] = useState<"top" | "mix">("top");
  const [topMetric, setTopMetric] = useState<"data" | "money">("data");
  const k = data?.kpis;
  const w = k?.wallet;
  const focused = q.iso2 ?? null;
  const per = q.granularity;
  const series = useMemo(() => data?.series ?? [], [data?.series]);
  const rows: TrendRow[] = useMemo(
    () =>
      series.map((b): TrendRow =>
        measure === "data"
          ? { bucket: b.bucket, label: axisLabel(b.bucket, per, locale), estimated: b.estimated, total: b.bytes / GB, data: b.bytes / GB }
          : { bucket: b.bucket, label: axisLabel(b.bucket, per, locale), estimated: b.estimated, total: b.spend, spend: b.spend, previous: b.previousSpend ?? -1 },
      ),
    [series, per, measure, locale],
  );
  const insight = useMemo(() => trendInsight(rows, measure === "data" ? gbOf : eur0, per, lang), [rows, measure, per, lang]);
  const openUsage = (o: Record<string, string | null | undefined>) => `/esim/usage?${qs({ from: q.from, to: q.to, country: focused, ...o })}`;
  const openDay = (bucket: string) => {
    const [from, to] = bucketRange(bucket);
    router.push(`/esim/usage?${qs({ from, to, country: focused })}`);
  };
  const names = useMemo(() => new Map([...(data?.options.countries ?? []).map((c) => [c.iso2, c.name] as const), ...(data?.countries ?? []).map((c) => [c.iso2, c.name] as const)]), [data?.options.countries, data?.countries]);
  const worldCountries = useWorld(data?.countries ?? NONE, focused, stale);
  const countries = useMemo(() => [...worldCountries].sort((a, b) => (countryMetric === "bytes" ? b.bytes - a.bytes : b.spend - a.spend)), [worldCountries, countryMetric]);
  const glow = useMemo(() => Object.fromEntries(countries.map((c) => [c.iso2, countryMetric === "bytes" ? c.bytes : c.spend])), [countries, countryMetric]);
  const networks = useMemo(() => [...(data?.networks ?? [])].sort((a, b) => (networkMetric === "bytes" ? b.bytes - a.bytes : b.spend - a.spend)), [data?.networks, networkMetric]);
  const plansSold = (data?.plans ?? []).reduce((a, p) => a + p.sold, 0);

  const spotlight: Spotlight | null =
    focused && k && !stale
      ? {
          iso2: focused,
          name: countryName(country, names, focused),
          stats: [
            { label: t("Spend"), value: eur0(k.spend.value) },
            { label: t("Data used"), value: gb(k.bytes.value) },
            { label: t("Active eSIMs"), value: k.activeEsims.value.toLocaleString(locale) },
            { label: t("Packages sold"), value: plansSold.toLocaleString(locale) },
          ],
          href: openUsage({}),
        }
      : null;

  const kpis = (
    <>
    {w && w.creditStatus !== "ok" ? <CreditBanner className="shrink-0 !py-2" status={w.creditStatus} credit={String(w.credit)} daysLeft={w.runwayDays} outstanding={String(w.outstanding)} /> : null}
    <div className="grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
      <KpiTile
        label={t("Spend")}
        value={k ? eur0(k.spend.value) : ""}
        trend={k?.spend}
        goodWhenUp={false}
        note={k && k.estimatedSpend > 0 ? t("incl. {amount} est.", { amount: eurShort(k.estimatedSpend) }) : undefined}
        loading={!k}
        title={k ? `${t("What your wallet paid for data in the period.")}${k.estimatedSpend > 0 ? t(" {amount} is estimated (provisional prices until tonight's report).", { amount: eur0(k.estimatedSpend) }) : ""}` : undefined}
      />
      <KpiTile label={t("Data used")} value={k ? gb(k.bytes.value) : ""} trend={k?.bytes} loading={!k} />
      <KpiTile label={t("Active eSIMs")} value={k ? k.activeEsims.value.toLocaleString(locale) : ""} trend={k?.activeEsims} loading={!k} title={t("eSIMs that used data in the period")} />
      <KpiTile label={t("Packages sold")} value={data ? plansSold.toLocaleString(locale) : ""} loading={!k} title={t("New eSIMs and assigned packages in the period")} />
      <KpiTile
        label={t("Credit")}
        value={w ? eur2(w.credit) : ""}
        note={w ? (w.outstanding > 0 ? t("{amount} owed", { amount: eur0(w.outstanding) }) : daysLeftShort(w.runwayDays, w.creditStatus)) : undefined}
        level={w?.level}
        href="/esim/wallet"
        loading={!k}
        title={w ? t("About {days} left at your average usage of the last 7 days ({amount} a day). When the credit runs out, every eSIM stops.", { days: daysLeftShort(w.runwayDays, w.creditStatus), amount: eur0(w.avgDailySpend) }) : undefined}
      />
    </div>
    </>
  );
  const globe = (
    <LiveGlobeCard
      values={glow}
      format={countryMetric === "bytes" ? gb : eur0}
      nameOf={(iso) => countryName(country, names, iso)}
      live={data?.live ?? null}
      signals={data?.signalCountries ?? NONE}
      generatedAt={data?.generatedAt ?? null}
      selected={focused}
      onSelect={focus}
      spotlight={spotlight}
      className="h-full"
    />
  );
  const chart = data ? (
    <ChartFill>
      <TrendChart
        title={t(measure === "data" ? "Data used" : "Spend")}
        insight={insight.text}
        data={rows}
        segments={[measure === "data" ? { key: "data", label: t("Data used"), color: "var(--primary)" } : { key: "spend", label: t("Spend"), color: "var(--accent)" }]}
        axisFormat={measure === "data" ? axisGb : axisEur}
        overflowFormat={measure === "data" ? axisGb : eurShort}
        average={insight.average}
        syncId={OVERVIEW_SYNC_ID}
        onSelect={openDay}
        selectHint={t("Click to open its usage")}
        switcher={{ value: measure, onChange: (v) => setMeasure(v as "spend" | "data"), options: [["spend", t("Spend")], ["data", t("Data")]] as const }}
        tooltipRows={(r) => {
          if (measure === "data") return [{ label: t("Data used"), value: gbOf(r.total), color: "var(--primary)", strong: true }];
          const prev = Number(r.previous);
          return [{ label: t("Spend"), value: eur2(r.total), color: "var(--accent)", strong: true }, ...(q.compare && prev >= 0 ? [{ label: t("Previous period"), value: eur2(prev) }] : [])];
        }}
      />
    </ChartFill>
  ) : (
    loadingCard
  );
  const planCols: Col<ResellerOverview["plans"][number]>[] = [
    { key: "name", header: t("Package template"), align: "left", className: "w-[44%]", cell: (p) => name(p.name) },
    { key: "sold", header: t("Sold"), cell: (p) => p.sold },
    { key: "spend", header: t("Spend"), cell: (p) => eur0(p.spend) },
  ];
  const customerCols: Col<ResellerOverview["customers"][number]>[] = [
    { key: "name", header: t("Customer"), align: "left", className: "w-[48%]", cell: (c) => c.name },
    { key: "esims", header: "eSIMs", cell: (c) => c.esims },
    { key: "spend", header: t("Spend"), cell: (c) => eur0(c.spend) },
  ];
  const attention = data?.attention ?? [];
  const details = (
    <TabbedCard
      tabs={[
        { key: "attention", label: t("Needs attention"), badge: attention.length, tone: "warning" },
        { key: "plans", label: t("Templates") },
        { key: "customers", label: t("Customers") },
      ]}
      value={tab}
      onChange={setTab}
      className="h-full"
    >
      {!data ? (
        <Skeleton className="h-full" />
      ) : tab === "attention" ? (
        <AttentionList items={attention} />
      ) : tab === "plans" ? (
        <MiniTable rows={data.plans} cols={planCols} rowKey={(p) => p.id} caption={t("Your package templates")} empty={t("No packages sold or used in this period")} />
      ) : (
        <MiniTable rows={data.customers} cols={customerCols} rowKey={(c) => c.id} caption={t("Top customers by spend")} empty={t("No customer usage in this period")} />
      )}
    </TabbedCard>
  );
  const topCountries = (
    <TopCountriesCard
      title={t(focused ? "Top countries · click one to switch" : "Top countries")}
      metric={countryMetric}
      onMetric={setCountryMetric}
      metrics={[["spend", t("Spend")], ["bytes", t("Data")]] as const}
      rows={countries.map((c) => ({ iso2: c.iso2, name: country(c.iso2, c.name), value: countryMetric === "bytes" ? c.bytes : c.spend, display: countryMetric === "bytes" ? gb(c.bytes) : eur0(c.spend) }))}
      selected={focused}
      onSelect={focus}
      onOpen={(iso2) => router.push(openUsage({ country: iso2 }))}
      loading={!data}
      className="h-full"
    />
  );
  const networksCard = (
    <NetworksRankCard
      metric={networkMetric}
      onMetric={setNetworkMetric}
      metrics={[["bytes", t("Data")], ["spend", t("Spend")]] as const}
      rows={networks.map((n) => ({ id: n.id, label: shortOperator(n.operator, n.country), code: n.iso2, value: networkMetric === "bytes" ? n.bytes : n.spend, display: networkMetric === "bytes" ? gb(n.bytes) : eur0(n.spend), href: openUsage({ network: n.id }) }))}
      moreHref={openUsage({})}
      loading={!data}
      className="h-full"
    />
  );
  const mix = planMix(data?.plans ?? [], (p) => (planMetric === "sold" ? p.sold : p.spend), (p) => p.spend, t("Other templates"), name);
  // ---- Top eSIMs: their own eSIMs by data or by spend; never Yesim cost or profit
  const top = data?.topEsims;
  const topRows: TopEsimItem[] = useMemo(
    () =>
      ((topMetric === "data" ? top?.byData : top?.byMoney) ?? []).map((r) => ({
        ...r,
        resellerName: null,
        money: r.spend,
        moneyTip: `${t("What your wallet paid in the period.")}${r.estimated ? ` ${t("Includes estimated charges.")}` : ""}`,
      })),
    [top, topMetric, t],
  );
  const bottomCard = (
    <TabbedCard
      tabs={[{ key: "top", label: t("Top eSIMs") }, { key: "mix", label: t("Package mix") }]}
      value={bottomTab}
      onChange={setBottomTab}
      action={
        bottomTab === "top" ? (
          <>
            <Seg label={t("Rank eSIMs by")} value={topMetric} onChange={setTopMetric} options={[["data", t("Data")], ["money", t("Spend")]] as const} />
            <ViewAll href={openUsage({ network: q.networkId, plan: q.planId, sort: topMetric === "data" ? "data" : "charge" })} label={t("View all")} />
          </>
        ) : (
          <Seg label={t("Package mix measure")} value={planMetric} onChange={setPlanMetric} options={[["spend", t("Spend")], ["sold", t("Sold")]] as const} />
        )
      }
      className="h-full"
    >
      {!data ? (
        <Skeleton className="h-full" />
      ) : bottomTab === "top" ? (
        <TopEsimsList rows={topRows} metric={topMetric} moneyLabel={t("Spend")} formatMoney={eurMoney} unusualMultiple={data.topEsims.unusualMultiple} canSeeSettings={false} empty={t("No usage in this period")} />
      ) : (
        <DonutBody
          title={t("Package mix")}
          slices={mix.slices}
          colorOf={mix.colorOf}
          format={planMetric === "sold" ? (v) => num(Math.round(v)) : eur0}
          totalLabel={t(planMetric === "sold" ? "packages sold" : "spend")}
          empty={t("No packages sold or used in this period")}
        />
      )}
    </TabbedCard>
  );
  return <Layout fit={fit} stale={stale} kpis={kpis} main={[globe, chart, details]} bottom={[topCountries, networksCard, bottomCard]} />;
}
