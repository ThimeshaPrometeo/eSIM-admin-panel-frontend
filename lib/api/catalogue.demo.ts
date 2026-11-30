/**
 * Demo catalogue: coverage, price list, plans, the sellable catalogue,
 * reseller plans and discounts. Prices use the backend formula and the
 * viewer's own prices (resellers never see supplier cost or markups).
 */
import { ApiError } from "./errors";
import { applyBuiltZones, CATALOGUE, forSponsor, NETWORK_BY_ID, networkProfileOf, sponsorCost, ZONE_BY_ID, zoneNetworks, zoneSponsor, type CatalogueZone } from "@/lib/demo/catalogue";
import type { DPlan, DState } from "@/lib/demo/model";
import { buyerPricePerMb, discountFor, holdFor, markupFor, planPerMbRange, pricePerMb, range, retailPricePerMb, type Buyer } from "@/lib/demo/pricing";
import { packageDayLines } from "@/lib/demo/rating";
import { planState, usedBytes } from "@/lib/demo/derive";
import { SPONSORS, SPONSOR_IDS, type SponsorId } from "@/lib/platform/sponsors";
import { formatSpeed, isSellable, recurringSummary, statusChange, TEMPLATE_STATUS_LABEL, type TemplateInput, type TemplateStatus } from "@/lib/platform/template-form";
import { holdSetter, priceStats, validateZone, type ZoneNetworkRow } from "@/lib/platform/zone-builder";
import { formatPlanData } from "@/lib/platform/units";
import { read, write } from "@/lib/demo/run";
import { audit, authorize, nowIso, requireRole, type Caller } from "@/lib/demo/session";
import { can } from "@/lib/platform/permissions";
import { isCountry, isPriced, type Network } from "@/lib/platform/coverage";
import { money } from "@/lib/platform/money";
import { priceListSyncedAt } from "@/lib/demo/supplier";
import { applyPriceChanges, diffPriceList, parsePriceListCsv } from "@/lib/demo/price-import";
import { DEFAULT_TIME_ZONE, dateInZone } from "@/lib/platform/dates";
import { BYTES } from "@/lib/platform/units";
import type {
  CatalogueItem,
  CoverageCountry,
  CoverageCountryDetail,
  Discount,
  Plan,
  PlanDetail,
  PlanPricingPreview,
  PriceList,
  PriceListImportPreview,
  PriceListImportResult,
  PricedNetwork,
  ResellerPlan,
  TemplatePackage,
  TemplateSaveResult,
  TemplateSyncResult,
  Zone,
  ZoneBuildInput,
  ZoneBuilderData,
  ZoneDetail,
  ZoneMovePreview,
  ZoneRow,
} from "@/lib/platform/types";

/** Reseller side: own prices. Tenant: supplier cost (direct sales are charged at cost). */
export function viewerBuyer(c: Caller): Buyer {
  return c.resellerId ? { kind: "reseller", resellerId: c.resellerId } : { kind: "house" };
}

/** Admin/staff may look at one reseller's prices instead of supplier cost; others always see their own. */
function coverageBuyer(c: Caller, resellerId: string | null | undefined): Buyer {
  return c.tenant && resellerId && c.s.resellers.some((r) => r.id === resellerId) ? { kind: "reseller", resellerId } : viewerBuyer(c);
}

/** What the active plans reach: their zones' networks and those networks' countries. */
function planReach(s: DState, sponsor: SponsorId | null = null) {
  const plans = s.plans.filter((p) => isSellable(p.status) && (!sponsor || p.sponsor === sponsor));
  const networks = new Set(plans.flatMap((p) => ZONE_BY_ID.get(p.zoneId)?.networkIds ?? []));
  const countries = new Set(CATALOGUE.networks.filter((n) => networks.has(n.id) && isCountry(n.iso2)).map((n) => n.iso2));
  /** The sponsors whose active templates reach a network. */
  const sponsorsOf = (networkId: string) => [...new Set(plans.filter((p) => ZONE_BY_ID.get(p.zoneId)?.networkIds.includes(networkId)).map((p) => p.sponsor))].sort();
  return { plans, networks, countries, sponsorsOf };
}

function priced(c: Caller, n: Network, planId: string | null = null, buyer: Buyer = viewerBuyer(c), sponsor: SponsorId = "SP05"): PricedNetwork {
  return {
    id: n.id,
    iso2: n.iso2,
    country: n.country,
    operator: n.operator,
    tadigs: n.tadigs,
    mccMnc: n.mccMnc,
    lte: n.lte,
    nr: n.nr,
    volte: n.volte,
    pricePerMb: buyerPricePerMb(c.s, buyer, n, planId, sponsor),
    ...(c.tenant ? { costPerMb: sponsorCost(n, planId ? zoneSponsor(c.s.plans.find((p) => p.id === planId)?.zoneId ?? "") : sponsor) } : {}),
    sponsor: planId ? zoneSponsor(c.s.plans.find((p) => p.id === planId)?.zoneId ?? "") : sponsor,
  };
}

export function zoneView(z: (typeof CATALOGUE.zones)[number]): Zone {
  const nets = zoneNetworks(z.id);
  return {
    id: z.id,
    name: z.name,
    supplierZoneId: z.supplierZoneId,
    sponsor: z.sponsor,
    networkProfile: z.networkProfile,
    source: z.source,
    demoZone: z.demoZone,
    networkCount: nets.length,
    countryCount: new Set(nets.filter((n) => isCountry(n.iso2)).map((n) => n.iso2)).size,
    unpricedNetworks: nets.filter((n) => !isPriced(n)).length,
  };
}

function soldCount(s: DState, planId: string) {
  return s.orders.filter((o) => o.planId === planId && (o.status === "completed" || o.status === "awaiting_funds")).length;
}

/** A package's place on the template's Packages tab. */
function templatePackageState(s: DState, p: DState["packages"][number]): TemplatePackage["state"] {
  const st = planState(s, p);
  if (st === "ended" || st === "expired") return "ended";
  if (st === "awaiting_funds" || st === "blocked_no_funds") return "awaiting_funds";
  const r = p.renewalId ? s.renewals.find((x) => x.id === p.renewalId) : undefined;
  if (r && r.status === "running" && r.created === p.renewalIndex) return "renewing";
  return "active";
}

/** Supplier cost per MB of a zone's priced networks, in its sponsor's prices. */
function zoneCost(zoneId: string) {
  const sp = zoneSponsor(zoneId);
  return range(zoneNetworks(zoneId).filter(isPriced).map((n) => sponsorCost(n, sp)!));
}

/** Who a change to the template reaches: live packages, eSIMs with a running series, and their resellers. */
function templateReach(s: DState, planId: string) {
  const live = s.packages.filter((x) => x.planId === planId && templatePackageState(s, x) !== "ended");
  const series = s.renewals.filter((r) => r.planId === planId && r.status === "running");
  const resellers = new Set(series.map((r) => r.resellerId ?? "house"));
  return { activePackages: live.length, runningSeries: series.length, resellers: resellers.size };
}

export function planView(s: DState, p: DPlan): Plan {
  const zone = ZONE_BY_ID.get(p.zoneId)!;
  const nets = zoneNetworks(p.zoneId);
  const cost = zoneCost(p.zoneId);
  const defaultBuyerHold = cost ? (p.dataBytes / BYTES.MB) * cost.max * (1 + s.settings.defaultMarkupPercent / 100) : 0;
  const pkgs = s.packages.filter((x) => x.planId === p.id);
  const reach = templateReach(s, p.id);
  return {
    id: p.id,
    name: p.name,
    sponsor: p.sponsor,
    zoneId: p.zoneId,
    zoneName: zone.name,
    demoZone: zone.demoZone,
    countries: [...new Set(nets.filter((n) => isCountry(n.iso2)).map((n) => n.iso2))].sort(),
    operators: [...new Set(nets.map((n) => n.operator))].sort((a, b) => a.localeCompare(b)),
    tadigs: [...new Set(nets.flatMap((n) => n.tadigs))].sort(),
    mccMncs: [...new Set(nets.flatMap((n) => n.mccMnc.split(",").map((x) => x.trim()).filter(Boolean)))].sort(),
    dataBytes: p.dataBytes,
    validityDays: p.validityDays,
    hotspot: p.hotspot,
    throttling: p.throttling,
    recurring: p.recurring,
    costEur: p.costEur === null ? null : money(p.costEur),
    priority: p.priority,
    destinationList: p.destinationList,
    status: p.status,
    allowedResellerIds: p.allowedResellerIds,
    holdOverride: p.holdOverride === null ? null : money(p.holdOverride),
    defaultHold: money(defaultBuyerHold),
    countryCount: new Set(nets.filter((n) => isCountry(n.iso2)).map((n) => n.iso2)).size,
    networkCount: nets.length,
    costPerMb: cost,
    spreadRatio: cost ? cost.max / cost.min : null,
    soldCount: soldCount(s, p.id),
    activePackages: reach.activePackages,
    packagesEver: pkgs.length,
    reach,
    renewalsPaused: p.renewalsPaused,
    ocsId: p.ocsId,
    createdAt: p.createdAt,
  };
}

/** A template as one buyer assigns it, in their prices. */
export function catalogueItem(s: DState, p: DPlan, buyer: Buyer, rp?: DState["resellerPlans"][number]): CatalogueItem {
  const r = planPerMbRange(s, p, buyer) ?? { min: 0, typical: 0, max: 0 };
  const mb = p.dataBytes / BYTES.MB;
  const nets = zoneNetworks(p.zoneId);
  return {
    planId: p.id,
    resellerPlanId: rp?.id ?? null,
    name: rp?.name ?? p.name,
    basePlanName: p.name,
    zoneName: ZONE_BY_ID.get(p.zoneId)!.name,
    sponsor: p.sponsor,
    dataBytes: p.dataBytes,
    validityDays: p.validityDays,
    hotspot: p.hotspot,
    recurring: p.recurring,
    countries: [...new Set(nets.filter((n) => isPriced(n) && isCountry(n.iso2)).map((n) => n.iso2))].sort(),
    perGb: { min: r.min * 1024, typical: r.typical * 1024, max: r.max * 1024 },
    total: { min: money(r.min * mb), typical: money(r.typical * mb), max: money(r.max * mb) },
    hold: money(holdFor(s, p, buyer)),
    sellingPrice: rp ? money(rp.sellingPrice) : null,
  };
}

/** May this reseller (null = direct sale) assign the template? */
export function mayAssign(p: DPlan, resellerId: string | null) {
  return isSellable(p.status) && (!p.allowedResellerIds || resellerId === null || p.allowedResellerIds.includes(resellerId));
}

/**
 * The Review step's numbers (and the plan form before it): supplier cost
 * range, the calculated default hold (data × the zone's dearest price at the
 * default markup) or the override, and the price per MB for direct sales
 * (retail markup) and for each reseller (markup and reseller-wide discount),
 * with each reseller's hold. Same formula as the price list and rating.
 */
export function previewFor(s: DState, zoneId: string, dataBytes: number, holdOverride: number | null): PlanPricingPreview {
  const sponsor = zoneSponsor(zoneId);
  const nets = zoneNetworks(zoneId);
  const pricedNets = nets.filter(isPriced);
  const cost = zoneCost(zoneId);
  const mb = dataBytes / BYTES.MB;
  const probe: DPlan = { id: "__preview", name: "", sponsor, zoneId, dataBytes, validityDays: 1, status: "available", priority: 1, destinationList: null, renewalsPaused: null, holdOverride, costEur: null, hotspot: true, throttling: null, recurring: null, allowedResellerIds: null, ocsId: null, createdAt: "" };
  const resellers = s.resellers.map((r) => {
    const buyer: Buyer = { kind: "reseller", resellerId: r.id };
    const perMb = planPerMbRange(s, probe, buyer);
    return { resellerId: r.id, name: r.companyName, status: r.status, perMb, hold: perMb || holdOverride !== null ? money(holdFor(s, probe, buyer)) : null };
  });
  const activeHolds = resellers.filter((r) => r.status === "active" && r.hold !== null).map((r) => Number(r.hold));
  return {
    zoneId,
    sponsor,
    countryCount: new Set(nets.filter((n) => isCountry(n.iso2)).map((n) => n.iso2)).size,
    networks: nets.map((n) => {
      const c = sponsorCost(n, sponsor);
      return { id: n.id, iso2: n.iso2, country: n.country, operator: n.operator, tadigs: n.tadigs, mccMnc: n.mccMnc, lte: n.lte, nr: n.nr, volte: n.volte, pricePerMb: c, costPerMb: c, sponsor };
    }),
    unpriced: nets.length - pricedNets.length,
    costPerMb: cost,
    spreadRatio: cost ? cost.max / cost.min : null,
    spreadWarning: !!cost && cost.max / cost.min > s.settings.spreadWarningRatio,
    spreadThreshold: s.settings.spreadWarningRatio,
    defaultHold: holdOverride !== null ? money(holdOverride) : cost ? money(mb * cost.max * (1 + s.settings.defaultMarkupPercent / 100)) : null,
    holdRange: activeHolds.length ? { min: money(Math.min(...activeHolds)), max: money(Math.max(...activeHolds)) } : null,
    retail: range(pricedNets.map((n) => retailPricePerMb(s, n, sponsor)!)),
    resellers,
  };
}

/** What the API takes for a template (the wizard's validated values). */
export type PlanInput = TemplateInput;

/** The values to enter in the OCS portal (Prepaid package management) when templates are made by hand. */
function ocsValues(s: DState, input: TemplateInput): { label: string; value: string }[] {
  const zone = ZONE_BY_ID.get(input.zoneId);
  const t = input.throttling;
  const r = input.recurring;
  return [
    { label: "Template name", value: input.name },
    { label: "Reseller", value: "B2B_ENIGMA (our supplier account)" },
    { label: "eSIM sponsor", value: input.sponsor },
    { label: "Location zone", value: zone?.name ?? input.zoneId },
    { label: "Priority", value: String(input.priority) },
    { label: "Cost (€)", value: input.costEur === null ? "(empty)" : input.costEur.toFixed(2) },
    { label: "Hotspot", value: input.hotspot ? "Allowed" : "Blocked" },
    { label: "Valid (days)", value: String(input.validityDays) },
    { label: "Data", value: `${formatPlanData(input.dataBytes)} (${input.dataBytes.toLocaleString("en-US")} bytes)` },
    { label: "MOC, MTC, MO-SMS, MT-SMS", value: "(empty: data only)" },
    { label: "Throttling", value: t ? `${t.thresholds.map((x) => `${x.percent}% → ${formatSpeed(x.kbps)}`).join(", ")}; if the limit can't be applied: ${t.onFail === "keep" ? "keep using without limit" : "block the package"}` : "Off" },
    { label: "Recurring", value: r ? recurringSummary(r) : "Off" },
  ].filter(() => !!s);
}

function checkTemplate(input: TemplateInput) {
  const zone = ZONE_BY_ID.get(input.zoneId);
  if (!zone) throw new ApiError(400, "VALIDATION", "Choose a location zone.");
  if (zone.sponsor !== input.sponsor) throw new ApiError(400, "VALIDATION", `This zone doesn't belong to ${input.sponsor}.`);
  if (!input.name.trim() || input.dataBytes <= 0 || input.validityDays < 1) throw new ApiError(400, "VALIDATION");
  if (!Number.isInteger(input.priority) || input.priority < 1) throw new ApiError(400, "VALIDATION", "Enter a priority of 1 or more.");
  if (input.status === "retired") throw new ApiError(400, "VALIDATION", "A new template is a Draft or Available.");
}

export type ResellerPlanInput = { planId: string; name: string; description: string; sellingPrice: number };
export type DiscountInput = { resellerId: string; planId: string | null; percent: number };


function newDiscount(c: Caller, resellerId: string, planId: string | null, percent: number): DState["discounts"][number] {
  return { id: `d${++c.s.seq}`, resellerId, planId, percent, status: "active", createdAt: nowIso(), effectiveAt: nowIso(), endedAt: null, createdBy: c.u.id };
}

/** The reference supplier price list, served to the demo import (app/demo-files). */
export const REFERENCE_PRICE_LIST = { name: "PriceList.csv", url: "/demo-files/PriceList.csv" };

async function fetchReferencePriceList(): Promise<string> {
  const res = await fetch(REFERENCE_PRICE_LIST.url);
  if (!res.ok) throw new ApiError(503, "PRICE_LIST_FILE_UNAVAILABLE", "The reference price list couldn't be read. Choose a file instead.");
  return res.text();
}

/** Previews waiting to be applied (kept for this visit only). */
const pendingImports = new Map<string, PriceListImportPreview>();
let importSeq = 0;

export const demoCatalogue = {
  // -------------------------------------------------------------- coverage
  /**
   * Coverage follows the supplier's structure, plan → zone → networks: the
   * countries reachable by at least one active plan (the union of the plans'
   * zones), each with the networks those zones hold there, priced or not.
   * Admin/staff with `scope: "all"` also get countries that have a priced
   * network but are in no active plan's zone (`inPlan: false`, all their
   * networks); resellers and assistants never do. `resellerId` (admin/staff):
   * that reseller's prices instead of supplier cost. `zoneId` is admin/staff only.
   */
  listCoverageCountries: (
    filters: { q?: string; zoneId?: string | null; planId?: string | null; tech?: "4g" | "5g" | null; resellerId?: string | null; scope?: "plans" | "all"; sponsor?: SponsorId | null } = {},
  ) =>
    read((): CoverageCountry[] => {
      const c = authorize("coverage");
      const buyer = coverageBuyer(c, filters.resellerId);
      const reach = planReach(c.s, filters.sponsor ?? null);
      const sponsorsIn = filters.sponsor ? [filters.sponsor] : [...SPONSOR_IDS];
      const withUnplanned = c.tenant && filters.scope === "all";
      const countryNets = new Map<string, Network[]>();
      for (const n of CATALOGUE.networks) if (isCountry(n.iso2)) countryNets.set(n.iso2, [...(countryNets.get(n.iso2) ?? []), n]);
      let nets = [...countryNets.entries()].flatMap(([iso2, list]) =>
        reach.countries.has(iso2) ? list.filter((n) => reach.networks.has(n.id)) : withUnplanned && list.some(isPriced) ? list : [],
      );
      if (filters.zoneId && c.tenant) nets = nets.filter((n) => ZONE_BY_ID.get(filters.zoneId!)?.networkIds.includes(n.id));
      if (filters.planId) {
        const plan = c.s.plans.find((p) => p.id === filters.planId);
        nets = plan ? nets.filter((n) => ZONE_BY_ID.get(plan.zoneId)?.networkIds.includes(n.id)) : [];
      }
      const by = new Map<string, Network[]>();
      for (const n of nets) by.set(n.iso2, [...(by.get(n.iso2) ?? []), n]);
      const q = filters.q?.trim().toLowerCase();
      return [...by.entries()]
        .map(([iso2, list]) => {
          // the cheapest price among the sponsors whose templates reach each network (all sponsors in the filter for a country in no template)
          const prices = list
            .flatMap((n) => (reach.networks.has(n.id) ? reach.sponsorsOf(n.id) : sponsorsIn).map((sp) => buyerPricePerMb(c.s, buyer, n, null, sp)))
            .filter((x): x is number => x !== null);
          return {
            iso2,
            name: list[0]!.country,
            networkCount: list.length,
            pricedCount: list.filter(isPriced).length,
            lte: list.some((n) => n.lte),
            nr: list.some((n) => n.nr),
            planCount: reach.plans.filter((p) => zoneNetworks(p.zoneId).some((n) => n.iso2 === iso2)).length,
            inPlan: reach.countries.has(iso2),
            fromPerMb: prices.length ? Math.min(...prices) : null,
          };
        })
        .filter((x) => !q || x.name.toLowerCase().includes(q) || x.iso2.toLowerCase() === q)
        .filter((x) => filters.tech !== "5g" || x.nr)
        .filter((x) => filters.tech !== "4g" || x.lte)
        .sort((a, b) => a.name.localeCompare(b.name));
    }),
  /**
   * One country: the networks the active plans' zones hold there (all its
   * networks for an admin looking at a country in no plan), "Plans that work
   * here", and for admin/staff the zones that contain it, with their size and
   * how many plans use them. Resellers and assistants get no zones, and a
   * country no plan reaches is not found for them. `scope: "all"` (admin/staff,
   * e.g. the pricing simulator): every network of the country from the price list.
   */
  getCoverageCountry: (iso2: string, opts: { resellerId?: string | null; scope?: "plans" | "all"; sponsor?: SponsorId | null } = {}) =>
    read((): CoverageCountryDetail => {
      const c = authorize("coverage");
      const buyer = coverageBuyer(c, opts.resellerId);
      const reach = planReach(c.s, opts.sponsor ?? null);
      const sponsorsIn = opts.sponsor ? [opts.sponsor] : [...SPONSOR_IDS];
      const all = CATALOGUE.networks.filter((n) => n.iso2 === iso2);
      const inPlan = reach.countries.has(iso2);
      if (!all.length || (!inPlan && (!c.tenant || !all.some(isPriced)))) throw new ApiError(404, "NOT_FOUND");
      const nets = inPlan && !(c.tenant && opts.scope === "all") ? all.filter((n) => reach.networks.has(n.id)) : all;
      const plans = reach.plans
        .filter((p) => zoneNetworks(p.zoneId).some((n) => n.iso2 === iso2))
        .map((p) => ({ id: p.id, name: p.name, dataBytes: p.dataBytes, validityDays: p.validityDays, zoneName: ZONE_BY_ID.get(p.zoneId)!.name, sponsor: p.sponsor, recurring: p.recurring }));
      const zones = c.tenant
        ? CATALOGUE.zones
            .filter((z) => all.some((n) => z.networkIds.includes(n.id)))
            .map((z) => ({ id: z.id, name: z.name, demoZone: z.demoZone, countryCount: zoneView(z).countryCount, planCount: c.s.plans.filter((p) => p.zoneId === z.id).length }))
            .sort((a, b) => b.planCount - a.planCount || a.name.localeCompare(b.name))
        : [];
      return {
        iso2,
        name: all[0]!.country,
        inPlan,
        // one line per network and sponsor whose templates reach it (each sponsor has its own price)
        networks: nets
          .flatMap((n) => {
            const sps = reach.networks.has(n.id) && !(c.tenant && opts.scope === "all") ? reach.sponsorsOf(n.id) : sponsorsIn;
            return sps.map((sp) => ({ ...priced(c, n, null, buyer, sp), id: sp === "SP05" ? n.id : `${n.id}@${sp}` }));
          })
          .sort((a, b) => (a.pricePerMb ?? Infinity) - (b.pricePerMb ?? Infinity)),
        plans,
        zones,
        priceBasis: buyer.kind === "reseller" && c.tenant ? "reseller" : c.tenant ? "cost" : "own",
      };
    }),
  listZones: () => read((): Zone[] => (authorize(["coverage", "plans"]), CATALOGUE.zones.map(zoneView))),

  // ------------------------------------------------------------ price list
  /**
   * The price list. Resellers and assistants: their own price per network.
   * Admin/staff: supplier cost, markup, discount, price, profit and margin for
   * one "Price for": a reseller (their markup and reseller-wide discount) or,
   * without one, direct sales at the retail markup. Same formula as the
   * simulator and the rating of usage (today's rates).
   */
  getCurrentPriceList: (opts: { resellerId?: string | null; sponsor?: SponsorId | null } = {}) =>
    read((): PriceList => {
      const c = authorize("price_lists");
      const s = c.s;
      const pickR = c.tenant && opts.resellerId ? s.resellers.find((r) => r.id === opts.resellerId) : null;
      if (c.tenant && opts.resellerId && !pickR) throw new ApiError(404, "NOT_FOUND");
      // the chain for this view: the viewer's own (reseller side), the picked reseller, or retail
      const rid = c.resellerId ?? pickR?.id ?? null;
      const markup = rid ? markupFor(s, rid) : s.settings.retailMarkupPercent;
      const discount = rid ? discountFor(s, rid, null) : 0;
      const zonesOf = (id: string, sp: SponsorId) => CATALOGUE.zones.filter((z) => z.sponsor === sp && z.networkIds.includes(id)).map((z) => z.name);
      const latest = [...s.priceVersions].reverse().find((v) => v.changes.length > 0) ?? null;
      const changeOf = new Map((latest?.changes ?? []).map((ch) => [ch.networkId, ch]));
      // network prices belong to a sponsor: one row per network and sponsor (filter: one sponsor, or all)
      const sponsors = opts.sponsor ? [opts.sponsor] : [...SPONSOR_IDS];
      const rows = sponsors.flatMap((sp) =>
        CATALOGUE.networks.map((n) => {
          const cost = sponsorCost(n, sp);
          const price = cost !== null ? pricePerMb(cost, markup, discount) : null;
          const ch = price !== null ? changeOf.get(n.id) : undefined;
          const oldCost = ch ? forSponsor(sp, n.id, ch.oldCost)! : null;
          const change = ch && oldCost !== null ? { oldPricePerMb: pricePerMb(oldCost, markup, discount), ...(c.tenant ? { oldCostPerMb: oldCost } : {}) } : null;
          const base = { ...priced(c, n, null, viewerBuyer(c), sp), id: sp === "SP05" ? n.id : `${n.id}@${sp}`, networkId: n.id, sponsor: sp, pricePerMb: price, zones: zonesOf(n.id, sp), change };
          if (!c.tenant) return base;
          return {
            ...base,
            costPerMb: cost,
            markupPercent: markup,
            discountPercent: discount,
            profitPerGb: price === null ? null : (price - cost!) * 1024,
            marginPercent: price === null ? null : price > 0 ? ((price - cost!) / price) * 100 : 0,
          };
        }),
      );
      const pricedRows = rows.filter((r) => r.pricePerMb !== null && isCountry(r.iso2));
      const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
      return {
        rows: rows.sort((a, b) => a.country.localeCompare(b.country) || a.operator.localeCompare(b.operator) || a.sponsor.localeCompare(b.sponsor)),
        sponsor: opts.sponsor ?? null,
        demoSponsors: SPONSORS.filter((x) => x.demoPrices).map((x) => x.id),
        syncedAt: priceListSyncedAt(s),
        version: s.priceVersions[s.priceVersions.length - 1]!.version,
        basis: c.tenant ? "chain" : "own",
        priceFor: !c.tenant ? null : pickR ? { kind: "reseller", resellerId: pickR.id, name: pickR.companyName } : { kind: "retail" },
        summary: {
          countriesPriced: new Set(pricedRows.map((r) => r.iso2)).size,
          networksPriced: pricedRows.length,
          avgCostPerGb: c.tenant ? mean(pricedRows.map((r) => r.costPerMb! * 1024)) : null,
          avgMarkupPercent: c.tenant ? mean(pricedRows.map(() => markup)) : null,
          avgMarginPercent: c.tenant ? mean(pricedRows.map((r) => ((r.pricePerMb! - r.costPerMb!) / r.pricePerMb!) * 100)) : null,
        },
        latestUpdate: latest
          ? { version: latest.version, effectiveFrom: latest.effectiveFrom, rises: latest.changes.filter((x) => x.newCost > x.oldCost).length, falls: latest.changes.filter((x) => x.newCost < x.oldCost).length }
          : null,
        updateMethod: s.settings.priceListUpdateMethod,
        importDefaultFile: REFERENCE_PRICE_LIST.name,
      };
    }),
  /** Admin: runs the price list sync now. Demo: prices are unchanged. */
  syncPriceList: () =>
    write(() => {
      const c = authorize("price_lists", "manage");
      requireRole(c, "admin");
      const at = new Date().toISOString();
      c.s.jobRuns.price_list_sync = at;
      audit(c, "price_list.synced", "price_list", "current", "Price list sync: no changes", null);
      return { status: "unchanged" as const, at };
    }),
  /**
   * Admin: what a supplier price list CSV would change. Without a file, the
   * demo uses the reference price list (docs/reference/PriceList.csv).
   */
  previewPriceListImport: async (file: { name: string; text: string } | null): Promise<PriceListImportPreview> => {
    const source = file ?? { name: REFERENCE_PRICE_LIST.name, text: await fetchReferencePriceList() };
    return read((): PriceListImportPreview => {
      const c = authorize("price_lists", "manage");
      requireRole(c, "admin");
      const preview = diffPriceList(parsePriceListCsv(source.text), source.name, `imp${++importSeq}`);
      pendingImports.set(preview.token, preview);
      return preview;
    });
  },
  /** Admin: applies a previewed import as a new price version (effective today). */
  applyPriceListImport: (token: string) =>
    write((): PriceListImportResult => {
      const c = authorize("price_lists", "manage");
      requireRole(c, "admin");
      const preview = pendingImports.get(token);
      if (!preview) throw new ApiError(409, "IMPORT_EXPIRED", "This preview has expired. Choose the file again.");
      pendingImports.delete(token);
      const at = nowIso();
      const result = applyPriceChanges(c.s, preview, dateInZone(new Date(at), DEFAULT_TIME_ZONE), at);
      c.s.jobRuns.price_list_sync = at;
      audit(
        c,
        "price_list.imported",
        "price_list",
        result.version ? `v${result.version}` : "current",
        `Price list imported from ${preview.fileName}: ${preview.up.length} up, ${preview.down.length} down${result.version ? ` (version ${result.version})` : ", no price changes"}`,
        null,
      );
      return result;
    }),

  // ------------------------------------------------------ package templates
  /** Package templates (admin/staff). `sponsor`, `zoneId`, `status` filter. */
  /**
   * Search finds templates by name or zone, and by any network in the
   * template's zone: country, operator, TADIG or MCC-MNC; such rows carry a
   * note, e.g. "matches: Vodafone Italy (ITAOM, 222-10)".
   */
  listPlans: (filters: { q?: string; status?: TemplateStatus | null; zoneId?: string | null; sponsor?: SponsorId | null } = {}) =>
    read((): Plan[] => {
      const c = authorize("plans");
      const q = filters.q?.trim().toLowerCase() ?? "";
      return c.s.plans
        .filter((p) => (!filters.status || p.status === filters.status) && (!filters.zoneId || p.zoneId === filters.zoneId) && (!filters.sponsor || p.sponsor === filters.sponsor))
        .map((p): Plan | null => {
          if (!q || p.name.toLowerCase().includes(q) || ZONE_BY_ID.get(p.zoneId)?.name.toLowerCase().includes(q)) return { ...planView(c.s, p), match: null };
          const note = networkMatch(zoneNetworks(p.zoneId), q);
          return note ? { ...planView(c.s, p), match: note } : null;
        })
        .filter((x): x is Plan => !!x);
    }),
  /** When the templates were last synced from OCS, and how they are created (API or by hand in the OCS portal). */
  getTemplateSettings: () =>
    read(() => {
      const c = authorize("plans");
      return { syncedAt: c.s.settings.templatesSyncedAt, writeMethod: c.s.settings.templateWriteMethod, pending: (c.s.pendingOcsTemplates ?? []).map((t) => t.name) };
    }),
  /**
   * "Sync from OCS": reads the templates at the supplier. Demo: the ones
   * entered by hand in the OCS portal (guide mode) arrive now; the rest are unchanged.
   */
  syncTemplates: () =>
    write((): TemplateSyncResult => {
      const c = authorize("plans", "manage");
      const at = new Date().toISOString();
      const pending = c.s.pendingOcsTemplates ?? [];
      let created = 0;
      let updated = 0;
      for (const t of pending) {
        const existing = t.planId ? c.s.plans.find((p) => p.id === t.planId) : undefined;
        if (existing) {
          applyTemplate(existing, t.input);
          updated++;
        } else {
          const p: DPlan = { id: `t${++c.s.seq}`, ...templateFields(t.input), renewalsPaused: null, ocsId: String(1262600 + c.s.seq), createdAt: at };
          c.s.plans.unshift(p);
          created++;
        }
      }
      c.s.pendingOcsTemplates = [];
      c.s.settings.templatesSyncedAt = at;
      audit(c, "plan.synced", "plan", "ocs", `Package templates synced from OCS: ${created} new, ${updated} changed`, null);
      return { at, created, updated, unchanged: c.s.plans.length - created - updated };
    }),
  /**
   * Template detail: Overview, Coverage, Pricing, Packages and Settings data.
   * Admin/staff: everything. Resellers and assistants (a template they may
   * assign): the same page in their own prices, without supplier cost, markup,
   * profit, IDs or settings, and only their own packages.
   */
  getPlan: (id: string) =>
    read((): PlanDetail => {
      const c = authorize(["plans", "reseller_plans", "sell_esim"]);
      const tenant = c.tenant && can(c.me.permissions, "plans", "view");
      const p = c.s.plans.find((x) => x.id === id);
      if (!p || (!tenant && (!c.resellerId || !mayAssign(p, c.resellerId)))) throw new ApiError(404, "NOT_FOUND");
      const nets = zoneNetworks(p.zoneId);
      const examples = tenant ? c.s.resellers.filter((r) => r.status === "active").slice(0, 3) : [];
      const preview = previewFor(c.s, p.zoneId, p.dataBytes, p.holdOverride);
      const own = (x: DState["packages"][number]) => tenant || c.s.esims.find((e) => e.id === x.esimId)?.resellerId === c.resellerId;
      const pkgs = c.s.packages.filter((x) => x.planId === p.id && own(x));
      const rows: TemplatePackage[] = pkgs
        .map((x) => {
          const e = c.s.esims.find((y) => y.id === x.esimId)!;
          const r = x.renewalId ? c.s.renewals.find((y) => y.id === x.renewalId) : undefined;
          const unit = p.recurring?.period === "daily" ? "Day" : p.recurring?.period === "weekly" ? "Week" : "Month";
          return {
            id: x.id,
            esimId: x.esimId,
            iccid: e.iccid,
            resellerName: e.resellerId ? (c.s.resellers.find((y) => y.id === e.resellerId)?.companyName ?? null) : null,
            state: templatePackageState(c.s, x),
            renewalLabel: r ? `${unit} ${x.renewalIndex ?? 1}${r.total ? ` of ${r.total}` : ""}` : null,
            startedAt: x.startedAt,
            expiresAt: x.expiresAt,
            usedBytes: usedBytes(c.s, x),
            limitBytes: x.limitBytes,
            createdAt: x.createdAt,
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const counts = { active: 0, awaiting_funds: 0, renewing: 0, ended: 0 };
      for (const r of rows) counts[r.state]++;
      const shown = (["active", "renewing", "awaiting_funds", "ended"] as const).flatMap((st) => rows.filter((r) => r.state === st).slice(0, 100));
      // revenue and profit from the rated usage lines (the same rating as Profit and statements)
      let revenue = 0;
      let cost = 0;
      if (tenant) {
        for (const x of pkgs) {
          const n = c.s.usage[x.id]?.mb.length ?? 0;
          for (let d = 0; d < n; d++)
            for (const l of packageDayLines(c.s, x, d)) {
              revenue += l.revenue;
              cost += l.cost;
            }
        }
      }
      // recurring: the template's series (own series for a reseller)
      const series = c.s.renewals.filter((r) => r.planId === p.id && (tenant || r.resellerId === c.resellerId));
      const seriesStats = p.recurring
        ? {
            active: series.filter((r) => r.status === "running").length,
            ended: series.filter((r) => r.status !== "running").length,
            waitingForFunds: rows.filter((r) => r.state === "awaiting_funds").length,
            runningSeries: series.filter((r) => r.status === "running").length,
            resellers: new Set(series.filter((r) => r.status === "running").map((r) => r.resellerId ?? "house")).size,
          }
        : null;
      const view = planView(c.s, p);
      const buyer = viewerBuyer(c);
      const ownHold = tenant ? money(p.holdOverride ?? Number(view.defaultHold)) : money(holdFor(c.s, p, buyer));
      // estimate for one eSIM over the full commitment, at the typical network and the default markup
      const n = p.recurring ? (p.recurring.renewals ?? 12) : 1;
      const typicalCost = zoneCost(p.zoneId)?.typical ?? null;
      const mb = p.dataBytes / BYTES.MB;
      const estimate =
        tenant && typicalCost !== null
          ? (() => {
              const cst = n * mb * typicalCost;
              const rev = n * mb * pricePerMb(typicalCost, c.s.settings.defaultMarkupPercent, 0);
              return { packages: n, revenue: money(rev), cost: money(cst), profit: money(rev - cst) };
            })()
          : null;
      const detail: PlanDetail = {
        ...view,
        viewer: tenant ? "tenant" : "reseller",
        networks: nets
          .map((n) => ({
            ...priced(c, n, p.id),
            costPerMb: tenant ? sponsorCost(n, p.sponsor) : null,
            examples: examples.map((r) => ({ resellerName: r.companyName, pricePerMb: buyerPricePerMb(c.s, { kind: "reseller", resellerId: r.id }, n, p.id) })),
          }))
          .sort((a, b) => a.country.localeCompare(b.country) || (a.costPerMb ?? a.pricePerMb ?? Infinity) - (b.costPerMb ?? b.pricePerMb ?? Infinity)),
        series: seriesStats,
        holdPerPackage: ownHold,
        estimate,
        resellerPlans: c.s.resellerPlans.filter((rp) => rp.planId === p.id && rp.status === "active" && (tenant || rp.resellerId === c.resellerId)).length,
        unpriced: preview.unpriced,
        retail: tenant ? preview.retail : null,
        resellerPrices: c.s.resellers
          .filter((r) => tenant || r.id === c.resellerId)
          .map((r) => {
            const b: Buyer = { kind: "reseller", resellerId: r.id };
            return { resellerId: r.id, name: r.companyName, status: r.status, allowed: !p.allowedResellerIds || p.allowedResellerIds.includes(r.id), perMb: planPerMbRange(c.s, p, b), hold: money(holdFor(c.s, p, b)) };
          }),
        packages: { counts, rows: shown, revenue: tenant ? money(revenue) : null, profit: tenant ? money(revenue - cost) : null },
      };
      if (tenant) return detail;
      // reseller side: their own prices only; no supplier cost, IDs, settings or other resellers
      const mine = planPerMbRange(c.s, p, buyer);
      return {
        ...detail,
        costPerMb: mine,
        spreadRatio: null,
        defaultHold: ownHold,
        holdOverride: null,
        allowedResellerIds: null,
        ocsId: null,
        zoneId: "",
        reach: { activePackages: 0, runningSeries: 0, resellers: 0 },
        renewalsPaused: p.renewalsPaused ? { reason: "", at: p.renewalsPaused.at, by: "" } : null,
      };
    }),
  pricingPreview: (input: { zoneId: string; dataBytes: number; holdOverride: number | null }) =>
    read((): PlanPricingPreview => {
      const c = authorize("plans");
      return previewFor(c.s, input.zoneId, input.dataBytes, input.holdOverride);
    }),
  /**
   * Admin: creates a template through the supplier API, or, when templates
   * are made by hand (Settings), keeps it for "Sync from OCS" and answers
   * with the values to enter in the OCS portal.
   */
  createPlan: (input: PlanInput) =>
    write((): TemplateSaveResult => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      checkTemplate(input);
      if (c.s.settings.templateWriteMethod === "ocs_portal") {
        c.s.pendingOcsTemplates = [...(c.s.pendingOcsTemplates ?? []), { planId: null, name: input.name.trim(), input }];
        audit(c, "plan.ocs_guide", "plan", input.name.trim(), `Template ${input.name.trim()} to be created in the OCS portal`, null);
        return { kind: "ocs_portal", templateName: input.name.trim(), values: ocsValues(c.s, input) };
      }
      const p: DPlan = { id: `t${++c.s.seq}`, ...templateFields(input), renewalsPaused: null, ocsId: String(1262600 + c.s.seq), createdAt: new Date().toISOString() };
      c.s.plans.unshift(p);
      audit(c, "plan.created", "plan", p.id, `Package template ${p.name} created`, null);
      return { kind: "saved", plan: planView(c.s, p) };
    }),
  updatePlan: (id: string, input: PlanInput) =>
    write((): TemplateSaveResult => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      const p = c.s.plans.find((x) => x.id === id);
      if (!p) throw new ApiError(404, "NOT_FOUND");
      checkTemplate(input);
      // our own fields (available to sell, resellers, hold) are saved here either way
      const ours = { status: input.status, allowedResellerIds: input.allowedResellerIds, holdOverride: input.holdOverride };
      const supplierChanged = supplierKeys.some((k) => JSON.stringify(p[k]) !== JSON.stringify(templateFields(input)[k]));
      if (c.s.settings.templateWriteMethod === "ocs_portal" && supplierChanged) {
        Object.assign(p, ours);
        c.s.pendingOcsTemplates = [...(c.s.pendingOcsTemplates ?? []).filter((t) => t.planId !== p.id), { planId: p.id, name: input.name.trim(), input }];
        audit(c, "plan.ocs_guide", "plan", p.id, `Template ${p.name}: changes to be made in the OCS portal`, null);
        return { kind: "ocs_portal", templateName: input.name.trim(), values: ocsValues(c.s, input) };
      }
      const turnedOff = !!p.recurring && !input.recurring;
      if (input.status !== p.status) {
        const ch = statusChange(p.status, input.status, c.s.packages.filter((x) => x.planId === p.id).length);
        if (!ch.allowed) throw new ApiError(409, "STATUS_CHANGE_REFUSED", ch.reason);
      }
      if (input.zoneId !== p.zoneId && ZONE_BY_ID.get(input.zoneId)?.sponsor !== p.sponsor) throw new ApiError(409, "SPONSOR_MISMATCH", "The eSIM sponsor can't change: choose a zone of the same sponsor.");
      applyTemplate(p, { ...input, destinationList: input.destinationList === undefined ? p.destinationList : input.destinationList });
      // the supplier's rule: turning recurring off stops future renewals for everyone on this template
      if (turnedOff) for (const r of c.s.renewals) if (r.planId === p.id && r.status === "running") Object.assign(r, { status: "stopped", nextOn: null, stoppedAt: nowIso(), stoppedBy: c.u.id });
      audit(c, "plan.updated", "plan", p.id, `Package template ${p.name} updated`, null);
      return { kind: "saved", plan: planView(c.s, p) };
    }),
  /** Settings tab: our own fields only (which resellers may sell it, hold override). */
  updatePlanSettings: (id: string, input: { allowedResellerIds: string[] | null; holdOverride: number | null }) =>
    write((): Plan => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      const p = c.s.plans.find((x) => x.id === id);
      if (!p) throw new ApiError(404, "NOT_FOUND");
      if (input.allowedResellerIds && input.allowedResellerIds.length === 0) throw new ApiError(400, "VALIDATION", "Choose at least one reseller, or allow all.");
      if (input.holdOverride !== null && !(input.holdOverride > 0)) throw new ApiError(400, "VALIDATION", "Enter a hold above €0.");
      Object.assign(p, { allowedResellerIds: input.allowedResellerIds, holdOverride: input.holdOverride });
      audit(c, "plan.updated", "plan", p.id, `Package template ${p.name}: settings saved`, null);
      return planView(c.s, p);
    }),
  /** The Status control: Draft / Available / Retired (lifecycle rules in `statusChange`). Nothing is deleted. */
  setPlanStatus: (id: string, status: TemplateStatus) =>
    write((): Plan => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      const p = c.s.plans.find((x) => x.id === id);
      if (!p) throw new ApiError(404, "NOT_FOUND");
      const ch = statusChange(p.status, status, c.s.packages.filter((x) => x.planId === p.id).length);
      if (!ch.allowed) throw new ApiError(409, "STATUS_CHANGE_REFUSED", ch.reason);
      const from = p.status;
      p.status = status;
      audit(c, "plan.status_changed", "plan", p.id, `Package template ${p.name}: ${TEMPLATE_STATUS_LABEL[from]} → ${TEMPLATE_STATUS_LABEL[status]}`, null);
      return planView(c.s, p);
    }),
  /**
   * "Renewals: running / paused" for every package of the template (admin;
   * reason required). Pausing stops each running series' future renewals;
   * running again resumes the series it paused (not ones stopped on an eSIM).
   */
  setTemplateRenewals: (id: string, running: boolean, reason: string) =>
    write((): Plan => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      const p = c.s.plans.find((x) => x.id === id);
      if (!p) throw new ApiError(404, "NOT_FOUND");
      if (!p.recurring) throw new ApiError(409, "NOT_RECURRING", "This template doesn't renew.");
      if (!reason.trim()) throw new ApiError(400, "VALIDATION", "Give a reason: it's kept in the audit log.");
      if (running === !p.renewalsPaused) throw new ApiError(409, "NO_CHANGE", running ? "Renewals are already running." : "Renewals are already paused.");
      const affected = c.s.renewals.filter((r) => r.planId === p.id && (running ? r.status === "stopped" && r.pausedByTemplate : r.status === "running"));
      const at = nowIso();
      for (const r of affected) {
        if (!running) Object.assign(r, { status: "stopped", nextOn: null, stoppedAt: at, stoppedBy: c.u.id, pausedByTemplate: true });
        else {
          const newest = c.s.packages.filter((x) => x.renewalId === r.id).sort((a, b) => (b.renewalIndex ?? 0) - (a.renewalIndex ?? 0))[0];
          const end = newest?.expiresAt ? dateInZone(new Date(newest.expiresAt), DEFAULT_TIME_ZONE) : null;
          Object.assign(r, { status: "running", nextOn: end ? nextDay(end) : null, stoppedAt: null, stoppedBy: null, pausedByTemplate: false });
        }
      }
      p.renewalsPaused = running ? null : { reason: reason.trim(), at, by: c.u.fullName };
      const resellers = new Set(affected.map((r) => r.resellerId ?? "house")).size;
      audit(c, running ? "plan.renewals_resumed" : "plan.renewals_paused", "plan", p.id, `${p.name}: renewals ${running ? "running again" : "paused"} for ${affected.length} eSIMs across ${resellers} resellers. Reason: ${reason.trim()}`, null);
      return planView(c.s, p);
    }),

  // ------------------------------------------------------------- location zones
  /** Location zones (admin/staff): each with its prices, templates and use. `includeUnused: false` hides unused zones. */
  listZoneRows: (filters: { sponsor?: SponsorId | null; includeUnused?: boolean; q?: string } = {}) =>
    read((): ZoneRow[] => {
      const c = authorize("plans");
      const q = filters.q?.trim().toLowerCase();
      return CATALOGUE.zones
        .map((z) => zoneRow(c.s, z))
        .filter((z) => (!filters.sponsor || z.sponsor === filters.sponsor) && (filters.includeUnused !== false || z.inUse) && (!q || z.name.toLowerCase().includes(q) || z.supplierZoneId.includes(q)))
        .sort((a, b) => Number(b.inUse) - Number(a.inUse) || a.name.localeCompare(b.name));
    }),
  /** One zone (admin/staff): networks with supplier cost and the price for retail or one reseller. */
  getZone: (id: string, opts: { resellerId?: string | null } = {}) =>
    read((): ZoneDetail => {
      const c = authorize("plans");
      const z = ZONE_BY_ID.get(id);
      if (!z) throw new ApiError(404, "NOT_FOUND");
      const r = opts.resellerId ? c.s.resellers.find((x) => x.id === opts.resellerId) : null;
      if (opts.resellerId && !r) throw new ApiError(404, "NOT_FOUND");
      const markup = r ? markupFor(c.s, r.id) : c.s.settings.retailMarkupPercent;
      const discount = r ? discountFor(c.s, r.id, null) : 0;
      const networks = zoneNetworks(z.id)
        .map((n) => {
          const row = networkRow(n, z.sponsor);
          return { ...row, pricePerMb: row.costPerMb === null ? null : pricePerMb(row.costPerMb, markup, discount) };
        })
        .sort((a, b) => a.country.localeCompare(b.country) || (a.costPerMb ?? Infinity) - (b.costPerMb ?? Infinity));
      const top = holdSetter(networks);
      const base = zoneRow(c.s, z);
      return {
        ...base,
        networks,
        holdSetter: top ? { id: top.id, operator: top.operator, country: top.country, costPerMb: top.costPerMb! } : null,
        spreadWarning: !!base.perGb && base.perGb.spread > c.s.settings.spreadWarningRatio,
        spreadThreshold: c.s.settings.spreadWarningRatio,
        defaultMarkupPercent: c.s.settings.defaultMarkupPercent,
        priceFor: r ? { kind: "reseller", resellerId: r.id, name: r.companyName } : { kind: "retail" },
      };
    }),
  /** The builder's network list: every network with the sponsor's supplier price (admin). */
  getZoneBuilder: (sponsor: SponsorId) =>
    read((): ZoneBuilderData => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      return {
        sponsor,
        networks: CATALOGUE.networks.map((n) => networkRow(n, sponsor)).sort((a, b) => a.country.localeCompare(b.country) || a.operator.localeCompare(b.operator)),
        defaultMarkupPercent: c.s.settings.defaultMarkupPercent,
        takenNames: CATALOGUE.zones.map((z) => z.name),
      };
    }),
  /**
   * "Build a zone" / "Build a new version": creates the zone (demo: at once;
   * at the supplier it may be portal-only, BB-40). Zones are never renamed or
   * deleted here: a changed zone is a new one, and the old one shows as Unused
   * once no template uses it.
   */
  buildZone: (input: ZoneBuildInput) =>
    write((): ZoneRow => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      const ids = [...new Set(input.networkIds)].filter((x) => NETWORK_BY_ID.has(x));
      const e = validateZone({ name: input.name, networkIds: ids }, CATALOGUE.zones.map((z) => z.name));
      if (Object.keys(e).length) throw new ApiError(400, "VALIDATION", Object.values(e)[0]);
      if (input.fromZoneId && ZONE_BY_ID.get(input.fromZoneId)?.sponsor !== input.sponsor) throw new ApiError(409, "SPONSOR_MISMATCH", "A new version keeps the zone's sponsor.");
      const seq = ++c.s.seq;
      const z: CatalogueZone = {
        id: `zb${seq}`,
        name: input.name.trim(),
        sponsor: input.sponsor,
        source: "built",
        demoZone: false,
        networkIds: ids,
        missingTadigs: [],
        supplierZoneId: String(82000 + seq),
        networkProfile: networkProfileOf(input.sponsor),
        createdAt: nowIso(),
        builtFrom: input.fromZoneId,
      };
      c.s.builtZones = [...(c.s.builtZones ?? []), z];
      applyBuiltZones(c.s.builtZones);
      audit(c, "zone.built", "zone", z.id, `Location zone ${z.name} built (${ids.length} networks)${input.fromZoneId ? `, new version of ${ZONE_BY_ID.get(input.fromZoneId)?.name}` : ""}`, null);
      return zoneRow(c.s, z);
    }),
  /** "Move templates to this zone": each template's price range and hold change. Default: the templates on the zone it was built from. */
  previewMoveTemplates: (toZoneId: string, planIds?: string[]) =>
    read((): ZoneMovePreview => {
      const c = authorize("plans", "manage");
      const to = ZONE_BY_ID.get(toZoneId);
      if (!to) throw new ApiError(404, "NOT_FOUND");
      const picked = c.s.plans.filter((p) => (planIds ? planIds.includes(p.id) : to.builtFrom ? p.zoneId === to.builtFrom : false) && p.sponsor === to.sponsor && p.zoneId !== to.id);
      const markup = c.s.settings.defaultMarkupPercent;
      const side = (zoneId: string, p: DPlan) => {
        const cost = zoneCost(zoneId);
        return { perGb: cost ? { min: cost.min * 1024, typical: cost.typical * 1024, max: cost.max * 1024 } : null, hold: money(p.holdOverride ?? (cost ? (p.dataBytes / BYTES.MB) * cost.max * (1 + markup / 100) : 0)) };
      };
      return {
        toZone: { id: to.id, name: to.name },
        templates: picked.map((p) => ({ id: p.id, name: p.name, status: p.status, fromZone: ZONE_BY_ID.get(p.zoneId)?.name ?? p.zoneId, before: side(p.zoneId, p), after: side(to.id, p), activePackages: templateReach(c.s, p.id).activePackages })),
      };
    }),
  /** Moves templates to a zone of the same sponsor (new packages use it; BB-41 for packages already sold). */
  moveTemplates: (toZoneId: string, planIds: string[]) =>
    write((): { moved: number } => {
      const c = authorize("plans", "manage");
      requireRole(c, "admin");
      const to = ZONE_BY_ID.get(toZoneId);
      if (!to) throw new ApiError(404, "NOT_FOUND");
      if (!planIds.length) throw new ApiError(400, "VALIDATION", "Choose at least one template.");
      const plans = planIds.map((id) => c.s.plans.find((p) => p.id === id));
      if (plans.some((p) => !p)) throw new ApiError(404, "NOT_FOUND");
      if (plans.some((p) => p!.sponsor !== to.sponsor)) throw new ApiError(409, "SPONSOR_MISMATCH", `Only ${to.sponsor} templates can move to this zone.`);
      for (const p of plans) {
        const from = ZONE_BY_ID.get(p!.zoneId)?.name;
        p!.zoneId = to.id;
        audit(c, "plan.zone_changed", "plan", p!.id, `Package template ${p!.name}: location zone ${from} → ${to.name}`, null);
      }
      return { moved: plans.length };
    }),

  // ------------------------------------------------------- sellable catalogue
  /** Sellable plans in the viewer's prices (`GET /plans/catalogue`), plus resellers' own named plans. */
  listPlansCatalogue: (filters: { q?: string; country?: string | null } = {}) =>
    read((): CatalogueItem[] => {
      const c = authorize(["sell_esim", "reseller_plans", "plans"]);
      const buyer = viewerBuyer(c);
      const q = filters.q?.trim().toLowerCase();
      const plans = c.s.plans.filter((p) => mayAssign(p, c.resellerId));
      const items = plans.map((p) => catalogueItem(c.s, p, buyer));
      const own = c.resellerId
        ? c.s.resellerPlans
            .filter((rp) => rp.resellerId === c.resellerId && rp.status === "active")
            .map((rp) => {
              const p = plans.find((x) => x.id === rp.planId);
              return p ? catalogueItem(c.s, p, buyer, rp) : null;
            })
            .filter((x): x is CatalogueItem => !!x)
        : [];
      return [...own, ...items].filter(
        (i) =>
          (!q || i.name.toLowerCase().includes(q) || i.zoneName.toLowerCase().includes(q) || i.countries.some((iso) => CATALOGUE.networks.find((n) => n.iso2 === iso)?.country.toLowerCase().includes(q))) &&
          (!filters.country || i.countries.includes(filters.country)),
      );
    }),

  // -------------------------------------------------------- reseller plans
  listResellerPlans: () =>
    read((): ResellerPlan[] => {
      const c = authorize("reseller_plans");
      return c.s.resellerPlans
        .filter((rp) => c.tenant || rp.resellerId === c.resellerId)
        .map((rp) => {
          const p = c.s.plans.find((x) => x.id === rp.planId)!;
          return {
            id: rp.id,
            planId: rp.planId,
            planName: p.name,
            name: rp.name,
            description: rp.description,
            sellingPrice: money(rp.sellingPrice),
            status: rp.status,
            resellerId: rp.resellerId,
            resellerName: c.s.resellers.find((r) => r.id === rp.resellerId)?.companyName ?? "",
            dataBytes: p.dataBytes,
            validityDays: p.validityDays,
            zoneName: ZONE_BY_ID.get(p.zoneId)!.name,
            createdAt: rp.createdAt,
          };
        })
        .sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === "active" ? -1 : 1));
    }),
  createResellerPlan: (input: ResellerPlanInput) =>
    write(() => {
      const c = authorize("reseller_plans", "manage");
      requireRole(c, "reseller", "assistant");
      const base = c.s.plans.find((p) => p.id === input.planId && isSellable(p.status));
      if (!base) throw new ApiError(409, "PLAN_NOT_ACTIVE", "Pick an active plan.");
      const rp = { id: `rp${++c.s.seq}`, resellerId: c.resellerId!, planId: input.planId, name: input.name.trim(), description: input.description.trim(), sellingPrice: input.sellingPrice, status: "active" as const, createdAt: new Date().toISOString() };
      c.s.resellerPlans.unshift(rp);
      return rp.id;
    }),
  updateResellerPlan: (id: string, input: ResellerPlanInput & { status?: "active" | "inactive" }) =>
    write(() => {
      const c = authorize("reseller_plans", "manage");
      requireRole(c, "reseller", "assistant");
      const rp = c.s.resellerPlans.find((x) => x.id === id && x.resellerId === c.resellerId);
      if (!rp) throw new ApiError(404, "NOT_FOUND");
      Object.assign(rp, { planId: input.planId, name: input.name.trim(), description: input.description.trim(), sellingPrice: input.sellingPrice, status: input.status ?? rp.status });
    }),
  deleteResellerPlan: (id: string) =>
    write(() => {
      const c = authorize("reseller_plans", "manage");
      requireRole(c, "reseller", "assistant");
      const rp = c.s.resellerPlans.find((x) => x.id === id && x.resellerId === c.resellerId);
      if (!rp) throw new ApiError(404, "NOT_FOUND");
      rp.status = "inactive";
    }),

  // ------------------------------------------------------------- discounts
  listDiscounts: () =>
    read((): Discount[] => {
      const c = authorize("discounts");
      return c.s.discounts
        .filter((d) => d.status === "active" && (c.tenant || d.resellerId === c.resellerId))
        .map((d) => ({
          id: d.id,
          resellerId: d.resellerId,
          resellerName: c.s.resellers.find((r) => r.id === d.resellerId)?.companyName ?? "",
          planId: d.planId,
          planName: d.planId ? (c.s.plans.find((p) => p.id === d.planId)?.name ?? null) : null,
          percent: d.percent,
          status: d.status,
          createdAt: d.createdAt,
        }))
        .sort((a, b) => a.resellerName.localeCompare(b.resellerName) || (a.planName ?? "").localeCompare(b.planName ?? ""));
    }),
  // Discount changes apply to usage from the moment they're saved; history is kept.
  createDiscount: (input: DiscountInput) =>
    write(() => {
      const c = authorize("discounts", "manage");
      requireRole(c, "admin");
      if (c.s.discounts.some((d) => d.status === "active" && d.resellerId === input.resellerId && d.planId === input.planId)) throw new ApiError(409, "DUPLICATE_DISCOUNT");
      const d = newDiscount(c, input.resellerId, input.planId, input.percent);
      c.s.discounts.push(d);
      audit(c, "discount.created", "discount", d.id, `Discount ${input.percent}%${input.planId ? ` on ${c.s.plans.find((p) => p.id === input.planId)?.name}` : ""}`, input.resellerId);
    }),
  updateDiscount: (id: string, input: { percent: number }) =>
    write(() => {
      const c = authorize("discounts", "manage");
      requireRole(c, "admin");
      const d = c.s.discounts.find((x) => x.id === id && x.status === "active");
      if (!d) throw new ApiError(404, "NOT_FOUND");
      audit(c, "discount.updated", "discount", d.id, `Discount changed from ${d.percent}% to ${input.percent}%`, d.resellerId);
      d.status = "inactive";
      d.endedAt = nowIso();
      c.s.discounts.push(newDiscount(c, d.resellerId, d.planId, input.percent));
    }),
  deleteDiscount: (id: string) =>
    write(() => {
      const c = authorize("discounts", "manage");
      requireRole(c, "admin");
      const d = c.s.discounts.find((x) => x.id === id && x.status === "active");
      if (!d) throw new ApiError(404, "NOT_FOUND");
      d.status = "inactive";
      d.endedAt = nowIso();
      audit(c, "discount.removed", "discount", d.id, `Discount ${d.percent}% removed`, d.resellerId);
    }),
  /**
   * Live preview for the discount form: the reseller's price per GB on a
   * sample network of the plan's zone (or Italy), before and after.
   */
  discountPreview: (input: { resellerId: string; planId: string | null; percent: number }) =>
    read(() => {
      const c = authorize("discounts");
      const plan = input.planId ? c.s.plans.find((p) => p.id === input.planId) : null;
      const nets = (plan ? zoneNetworks(plan.zoneId) : zoneNetworks("lz79313")).filter(isPriced);
      const sample = [...nets].sort((a, b) => a.costPerMb! - b.costPerMb!)[Math.floor(nets.length / 2)]!;
      const markup = markupFor(c.s, input.resellerId);
      const current = discountFor(c.s, input.resellerId, input.planId);
      return {
        network: `${sample.operator} (${sample.country})`,
        beforePerGb: pricePerMb(sample.costPerMb!, markup, current) * 1024,
        afterPerGb: pricePerMb(sample.costPerMb!, markup, input.percent) * 1024,
        currentPercent: current,
      };
    }),
};

export type CatalogueApi = typeof demoCatalogue;
export { NETWORK_BY_ID };

const supplierKeys = ["name", "sponsor", "zoneId", "costEur", "priority", "hotspot", "validityDays", "dataBytes", "throttling", "recurring"] as const;

/** A template's stored fields from the API input. */
function templateFields(input: TemplateInput): Omit<DPlan, "id" | "ocsId" | "createdAt" | "renewalsPaused"> {
  return {
    name: input.name.trim(),
    sponsor: input.sponsor,
    zoneId: input.zoneId,
    priority: input.priority,
    destinationList: input.destinationList ?? null,
    dataBytes: input.dataBytes,
    validityDays: input.validityDays,
    status: input.status,
    holdOverride: input.holdOverride,
    costEur: input.costEur,
    hotspot: input.hotspot,
    throttling: input.throttling,
    recurring: input.recurring,
    allowedResellerIds: input.allowedResellerIds,
  };
}

function applyTemplate(p: DPlan, input: TemplateInput) {
  Object.assign(p, templateFields(input));
}


/** A network as the zone pages see it: supplier €/MB in the sponsor's prices. */
function networkRow(n: Network, sponsor: SponsorId): ZoneNetworkRow {
  return { id: n.id, iso2: n.iso2, country: n.country, operator: n.operator, tadigs: n.tadigs, mccMnc: n.mccMnc, lte: n.lte, nr: n.nr, volte: n.volte, costPerMb: isPriced(n) ? sponsorCost(n, sponsor) : null };
}

function zoneRow(s: DState, z: CatalogueZone): ZoneRow {
  const templates = s.plans.filter((p) => p.zoneId === z.id).map((p) => ({ id: p.id, name: p.name, status: p.status }));
  const from = z.builtFrom ? ZONE_BY_ID.get(z.builtFrom) : undefined;
  return {
    ...zoneView(z),
    perGb: priceStats(zoneNetworks(z.id).map((n) => ({ costPerMb: isPriced(n) ? sponsorCost(n, z.sponsor) : null }))),
    templates: templates.sort((a, b) => a.name.localeCompare(b.name)),
    inUse: templates.length > 0,
    createdAt: z.createdAt ?? null,
    builtFrom: from ? { id: from.id, name: from.name } : null,
  };
}

/** The search note for a template found by one of its zone's networks: "Vodafone Italy (ITAOM, 222-10)". */
export function networkMatch(nets: readonly Network[], q: string): string | null {
  const hit = nets.find(
    (n) => n.country.toLowerCase().includes(q) || n.iso2.toLowerCase() === q || n.operator.toLowerCase().includes(q) || n.tadigs.some((t) => t.toLowerCase().includes(q)) || n.mccMnc.split(",").some((m) => m.trim().includes(q)),
  );
  if (!hit) return null;
  if (hit.country.toLowerCase().includes(q) && !hit.operator.toLowerCase().includes(q)) return hit.country;
  const mcc = hit.mccMnc.split(",").map((m) => m.trim());
  const shownMcc = mcc.find((m) => m.includes(q)) ?? mcc[0];
  const tadig = hit.tadigs.find((t) => t.toLowerCase().includes(q)) ?? hit.tadigs[0];
  return `${hit.operator} (${[tadig, shownMcc].filter(Boolean).join(", ")})`;
}

function nextDay(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
