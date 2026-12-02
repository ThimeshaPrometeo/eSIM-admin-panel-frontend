/**
 * Demo seed (docs/demo-data.md). Deterministic for a given day: one PRNG with
 * a fixed seed, dates relative to "today" in Asia/Colombo so the demo always
 * looks current. Wallet credit is the sum of its ledger, walked with the
 * credit rules of ./billing (usage taken from the credit, the stop at the
 * threshold, outstanding usage after it); charges follow ./rating.
 */
import { isPriced, type Network } from "@/lib/platform/coverage";
import { addDays, dateInZone, daysBetween, DEFAULT_TIME_ZONE, formatDate } from "@/lib/platform/dates";
import type { Grants } from "@/lib/platform/permission-matrix";
import type { InstallStatus } from "@/lib/platform/status";
import { BYTES } from "@/lib/platform/units";
import { applyCostOverrides, CATALOGUE, zoneNetworks } from "./catalogue";
import { forEachPackageDay, forgetLastNetworks, packageCharges } from "./rating";
import { creditStatus, liveEsimsOf } from "./derive";
import { levelReason } from "./billing";
import { replayCreditHistory } from "./credit-notify";
import { defaultNotificationSettings, defaultRecipients } from "@/lib/platform/credit-notifications";
import { demoIp } from "./ip";
import { periodDays } from "@/lib/platform/template-form";
import type { DAlert, DAudit, DEsim, DLedger, DNotification, DOrder, DPackage, DPlan, DRenewal, DState, DTopup, DUsage, DUser } from "./model";
import { SCHEMA_VERSION } from "./model";
import { buyerPricePerMb, expectedCostFor, round2, type Buyer } from "./pricing";
import { createRng, luhn, type Rng } from "./rng";
import { esimDisplayName } from "@/lib/platform/esim-rules";

export const SEED = 20261119;
export const SMDP_ADDRESS = "smdp.demo-supplier.example";
const DAYS = 90;

/** ISO instant for a Colombo local time on `today + offset` days. */
function instant(today: string, offset: number, hour = 10, minute = 0) {
  const d = addDays(today, offset);
  return new Date(`${d}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:30`).toISOString();
}

/*
 * Where our customers really use data (docs/demo-data.md §2). Each plan has
 * named destinations with their weight; every other country in its zone
 * shares the plan's tail weight, cheaper countries more often (real traffic
 * goes where data is affordable). By data: Italy, Spain, the UAE, Thailand
 * and Morocco carry about 60–70%; by revenue Morocco and the UAE rank higher
 * because their networks are expensive.
 */
const PLAN_MIX: Record<string, { named: readonly (readonly [string, number])[]; tail: number }> = {
  // the Italy zone: Italy only
  "t-italy": { named: [["IT", 1]], tail: 0 },
  "t-italy-5m": { named: [["IT", 1]], tail: 0 },
  "t-italy-50": { named: [["IT", 1]], tail: 0 },
  "t-italy-2m": { named: [["IT", 1]], tail: 0 },
  // ENIGMA_LZ: mostly European trips (Italy, Spain), Cesare also Morocco
  "t-enigma": { named: [["IT", 26], ["ES", 30]], tail: 44 },
  "t-cesare-6m": { named: [["IT", 26], ["ES", 24], ["MA", 11]], tail: 39 },
  "t-spicce-6m": { named: [["IT", 34], ["ES", 22]], tail: 44 },
  // Orange (SP06): mostly the UAE and Thailand
  "t-orange-spiccia": { named: [["AE", 44], ["TH", 34]], tail: 26 },
  "t-orange-50": { named: [["AE", 16], ["TH", 22]], tail: 62 },
  "t-orange-50-6m": { named: [["AE", 16], ["TH", 22]], tail: 62 },
};
/** Operator shares where we know them; elsewhere a country's networks get falling weights. */
const OPERATOR_MIX: Record<string, readonly (readonly [RegExp, number])[]> = {
  IT: [[/Iliad/, 31], [/Vodafone/, 30], [/Wind/, 30], [/TIM/, 9]],
  ES: [[/Movistar/, 58], [/Orange/, 24], [/Vodafone/, 18]],
  AE: [[/^DU\b/, 50], [/Etisalat/, 50]],
  TH: [[/AIS/, 45], [/DTAC/, 35], [/True/, 20]],
  MA: [[/Maroc Telecom/, 1]],
};
const FALLING = [1, 0.7, 0.5, 0.35, 0.25, 0.18];

const zoneCountryCache = new Map<string, Map<string, Network[]>>();
/** The zone's priced networks, by country. */
function zoneCountries(zoneId: string) {
  let m = zoneCountryCache.get(zoneId);
  if (!m) {
    m = new Map();
    for (const n of zoneNetworks(zoneId)) {
      if (!isPriced(n) || n.iso2 === "--") continue;
      const list = m.get(n.iso2) ?? [];
      list.push(n);
      m.set(n.iso2, list);
    }
    zoneCountryCache.set(zoneId, m);
  }
  return m;
}

/** Tail countries: cheaper ones are visited more (by the cheapest network's €/GB). */
function cheapness(nets: Network[]) {
  const perGb = Math.min(...nets.map((n) => n.costPerMb! * 1024));
  // above €4/GB a single traveller costs as much as dozens in Europe: not in the demo's tail
  return perGb <= 1 ? 1 : perGb <= 2 ? 0.3 : perGb <= 4 ? 0.02 : 0;
}

/** A country to visit in a zone (not one of `exclude`). */
function pickCountry(rng: Rng, planId: string, zoneId: string, exclude: string[] = []): string {
  const mix = PLAN_MIX[planId];
  const countries = zoneCountries(zoneId);
  const named = new Map(mix?.named ?? []);
  const tail = [...countries].filter(([iso]) => !named.has(iso) && !exclude.includes(iso));
  const tailTotal = tail.reduce((a, [, nets]) => a + cheapness(nets), 0) || 1;
  const options: [string, number][] = [
    ...[...named].filter(([iso]) => countries.has(iso) && !exclude.includes(iso)),
    ...tail.map(([iso, nets]) => [iso, ((mix?.tail ?? 1) * cheapness(nets)) / tailTotal] as [string, number]),
  ];
  return options.length ? rng.weighted(options) : [...countries.keys()][0]!;
}

/** A network in a country: known operator shares, else falling weights in a stable order. */
function pickOperator(rng: Rng, zoneId: string, iso: string, not?: string): Network | null {
  const nets = (zoneCountries(zoneId).get(iso) ?? []).filter((n) => n.id !== not);
  if (!nets.length) return null;
  const ops = OPERATOR_MIX[iso];
  const known = ops ? nets.map((n) => [n, ops.find(([re]) => re.test(n.operator))?.[1] ?? 0] as const).filter(([, w]) => w > 0) : [];
  if (known.length) return rng.weighted(known);
  // elsewhere: networks above €4/GB are left out (one traveller there would dwarf the rest), cheaper ones are more likely
  const affordable = nets.filter((n) => n.costPerMb! * 1024 <= 4);
  const ordered = (affordable.length ? affordable : nets).sort((a, b) => a.costPerMb! - b.costPerMb! || a.id.localeCompare(b.id));
  return rng.weighted(ordered.map((n, i) => [n, FALLING[i] ?? 0.05] as const));
}

/**
 * A plan's trip: one country for a local plan, and for regional plans one to
 * three countries (e.g. Italy, then France, then Spain), the usage days split
 * between them. On some legs the phone also roams onto a second operator.
 */
function planTrip(rng: Rng, plan: Pick<DPlan, "id" | "zoneId">, days: number) {
  const zoneId = plan.zoneId;
  const legsWanted = zoneCountries(zoneId).size <= 1 ? 1 : rng.weighted([[1, 64], [2, 25], [3, 11]] as const);
  const visited: string[] = [];
  const cuts = [0, ...Array.from({ length: legsWanted - 1 }, () => Math.floor(rng.float(0.2, 0.85) * days))].sort((a, b) => a - b);
  const legs: { from: number; networkId: string; altNetworkId: string | null }[] = [];
  for (const from of cuts) {
    const iso = pickCountry(rng, plan.id, zoneId, visited);
    visited.push(iso);
    const net = pickOperator(rng, zoneId, iso);
    if (!net) continue;
    const alt = rng.chance(0.6) ? pickOperator(rng, zoneId, iso, net.id) : null;
    legs.push({ from: legs.length ? Math.max(from, legs[legs.length - 1]!.from + 1) : 0, networkId: net.id, altNetworkId: alt?.id ?? null });
  }
  return legs;
}

export function createSeed(now: Date = new Date()): DState {
  // a new demo starts from the reference supplier prices (no imports yet)
  applyCostOverrides({});
  const rng = createRng(SEED);
  const today = dateInZone(now, DEFAULT_TIME_ZONE);
  // nothing happens in the future: a time later today than "now" moves to earlier today (deterministic)
  const at = (offset: number, h?: number, m?: number) => {
    const iso = instant(today, offset, h, m);
    if (Date.parse(iso) <= now.getTime()) return iso;
    const startOfDay = Date.parse(instant(today, 0, 0, 0));
    const span = Math.max(60000, now.getTime() - startOfDay - 60000);
    const minutes = ((h ?? 10) * 60 + (m ?? 0)) / (24 * 60);
    return new Date(startOfDay + Math.floor(span * minutes)).toISOString();
  };
  let seq = 1000;
  const id = (prefix: string) => `${prefix}${++seq}`;

  // ---------------------------------------------------------------- people
  const staffRoles = [
    {
      id: "sr-support",
      name: "Support",
      grants: {
        dashboard: "view", sell_esim: "manage", esims: "manage", usage: "view", orders: "manage", alerts: "manage", customers: "manage",
        coverage: "view", price_lists: "view", plans: "view", discounts: "view", resellers: "view", assistants: "view", wallets: "view",
        transactions: "view", topup_requests: "view", audit_log: "view", reseller_plans: "view",
      } as Grants,
    },
    {
      id: "sr-finance",
      name: "Finance",
      grants: {
        dashboard: "view", wallets: "manage", transactions: "view", topup_requests: "manage", invoices: "manage", profit_reports: "view",
        resellers: "view", price_lists: "view", coverage: "view", plans: "view", discounts: "view",
      } as Grants,
    },
  ];

  const resellers = [
    { id: "r1", companyName: "Lanka Roam Travels", contactName: "Amaya Jayasuriya", email: "amaya@lankaroam.example", phone: "+94 77 412 3388", status: "active" as const, markupPercent: 25, createdAt: at(-240) },
    { id: "r2", companyName: "Blue Horizon Tours", contactName: "Thilan Wickramasinghe", email: "thilan@bluehorizon.example", phone: "+94 71 220 9145", status: "active" as const, markupPercent: 15, createdAt: at(-300) },
    { id: "r3", companyName: "Nomad Connect", contactName: "Rehan Gunawardena", email: "rehan@nomadconnect.example", phone: "+94 76 551 0072", status: "active" as const, markupPercent: 22, createdAt: at(-180) },
    { id: "r4", companyName: "Coral Bay Holidays", contactName: "Shanika de Silva", email: "shanika@coralbay.example", phone: "+94 70 318 6620", status: "active" as const, markupPercent: 18, createdAt: at(-120) },
    { id: "r5", companyName: "Atlas Mobile Partners", contactName: "Pradeep Kumara", email: "pradeep@atlasmobile.example", phone: "+94 75 904 2231", status: "active" as const, markupPercent: 20, createdAt: at(-150) },
    { id: "r6", companyName: "Sunset Trails", contactName: "Malsha Herath", email: "malsha@sunsettrails.example", phone: "+94 72 667 1409", status: "suspended" as const, markupPercent: 24, createdAt: at(-200) },
  ];

  const user = (u: Partial<DUser> & Pick<DUser, "id" | "username" | "fullName" | "email" | "role">): DUser => ({
    resellerId: null,
    staffRoleId: null,
    grants: {},
    status: "active",
    locked: false,
    lockedUntil: null,
    mfaEnrolled: true,
    mfaEnrolledAt: null,
    recoveryCodesLeft: 10,
    passkeys: [],
    mustChangePassword: false,
    invitePending: false,
    lastSignInAt: at(-rng.int(0, 6), rng.int(8, 18), rng.int(0, 59)),
    createdAt: at(-rng.int(120, 320)),
    ...u,
  });
  const users: DUser[] = [
    user({
      id: "u-admin",
      username: "nadeesha",
      fullName: "Nadeesha Perera",
      email: "nadeesha@company.example",
      role: "admin",
      recoveryCodesLeft: 8,
      passkeys: [{ id: "pk-1", name: "MacBook Touch ID", createdAt: at(-140, 10, 12), lastUsedAt: at(-1, 9, 2) }],
    }),
    user({ id: "u-support", username: "kasun", fullName: "Kasun Silva", email: "kasun@company.example", role: "staff", staffRoleId: "sr-support" }),
    // a new Finance colleague, invited two days ago: hasn't set a password or 2FA yet (link valid for 72 hours)
    user({ id: "u-finance", username: "dilini", fullName: "Dilini Fernando", email: "dilini@company.example", role: "staff", staffRoleId: "sr-finance", mfaEnrolled: false, recoveryCodesLeft: 0, invitePending: true, lastSignInAt: null, createdAt: at(-2) }),
    ...resellers.map((r, i) =>
      user({
        id: `u-${r.id}`,
        username: ["amaya", "thilan", "rehan", "shanika", "pradeep", "malsha"][i]!,
        fullName: r.contactName,
        email: r.email,
        role: "reseller",
        resellerId: r.id,
      }),
    ),
    user({
      id: "u-sahan",
      username: "sahan",
      fullName: "Sahan Bandara",
      email: "sahan@lankaroam.example",
      role: "assistant",
      resellerId: "r1",
      grants: { dashboard: "view", sell_esim: "manage", esims: "manage", customers: "manage", coverage: "view", price_lists: "view" },
    }),
    user({
      id: "u-ishara",
      username: "ishara",
      fullName: "Ishara Weerasinghe",
      email: "ishara@lankaroam.example",
      role: "assistant",
      resellerId: "r1",
      grants: { dashboard: "view", wallets: "view", transactions: "view", invoices: "view", topup_requests: "manage" },
      // 10 failed sign-ins a few minutes ago: locked until an admin unlocks or 15 minutes pass
      locked: true,
      lockedUntil: new Date(now.getTime() + 11 * 60000).toISOString(),
    }),
    user({ id: "u-ruwan", username: "ruwan", fullName: "Ruwan Dissanayake", email: "ruwan@lankaroam.example", role: "assistant", resellerId: "r1", status: "disabled", grants: { dashboard: "view" }, lastSignInAt: at(-16, 17, 40) }),
  ];

  const FIRST = ["Nimal", "Dinithi", "Ayesha", "Chamara", "Hiruni", "Kavindu", "Sanduni", "Tharindu", "Isuru", "Nethmi", "Sachini", "Lahiru", "Oshadi", "Ravindu", "Anjali", "Mihiri", "Yasas", "Pasindu", "Gayani", "Dulaj", "Emma", "Lucas", "Sofia", "Noah", "Mia", "Leo", "Hana", "Arjun", "Priya", "Omar"];
  // Sri Lankan first names with Sri Lankan surnames; travellers from abroad with surnames from abroad
  const LAST_LK = ["Perera", "Fernando", "de Silva", "Jayawardena", "Ranasinghe", "Wijesinghe", "Abeysekera", "Karunaratne", "Senanayake", "Mendis"];
  const LAST_INTL = ["Rossi", "Müller", "Tanaka", "Khan", "Nair", "Haddad", "Martin", "Novak"];
  const owners: (string | null)[] = [null, "r1", "r2", "r3", "r4", "r5", "r6"];
  const customers = Array.from({ length: 60 }, (_, i) => {
    const first = FIRST[i % FIRST.length]!;
    const lastNames = i % FIRST.length < 20 ? LAST_LK : LAST_INTL;
    const last = lastNames[(i * 7) % lastNames.length]!;
    const resellerId = i < 20 ? null : owners[1 + (i % 6)]!;
    return {
      id: `c${i + 1}`,
      name: `${first} ${last}`,
      email: `${first}.${last}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z.]/g, "") + "@mail.example",
      phone: `+94 7${rng.int(0, 8)} ${rng.digits(3)} ${rng.digits(4)}`,
      resellerId,
      createdAt: at(-rng.int(10, 160)),
    };
  });

  // ------------------------------------------------------------ catalogue
  const GB = BYTES.GB;
  /*
   * The account's real package templates (OCS "Prepaid package templates"):
   * Italy, Italy 5 months, Italy 50GB, Italy 2 months (zone Italy, SP05);
   * Orange 50GB, Orange Spiccia, Orange 50GB 6 Months (zone Orange, SP06);
   * ENIGMA_PLAN, 6 months Cesare, Schede Spicce 6 mesi (ENIGMA_LZ, SP05).
   * Valid 31 days and renewing monthly (as many packages as the name says:
   * Italy 7, or until stopped), except Italy 2 months (65 days, no renewal).
   * Italy (supplier ID 1262510) is 30 GB, priority 1, destination list Italy.
   * Throttling off, hotspot allowed. Data amounts the names don't give are
   * the demo's choice. ENIGMA_LZ and Orange reach €38/GB at their dearest
   * network; usage is charged per MB from the reseller's credit, so nothing
   * is reserved up front.
   * Lifecycle for the demo: Italy 50GB is a Draft (never sold), Orange 50GB
   * is Retired (no new sales; its packages keep working); the rest Available.
   */
  const ENIGMA = "lz51012";
  const ITALY = "lz79313";
  const ORANGE = "z-orange";
  const monthly = (renewals: number | null): DPlan["recurring"] => ({ period: "monthly", every: 1, renewals, carryOver: false });
  const template = (id: string, ocsId: string, name: string, sponsor: DPlan["sponsor"], zoneId: string, gb: number, validityDays: number, recurring: DPlan["recurring"], created: number, extra: Partial<DPlan> = {}): DPlan => ({
    id,
    name,
    sponsor,
    zoneId,
    dataBytes: gb * GB,
    validityDays,
    status: "available",
    priority: 1,
    destinationList: null,
    renewalsPaused: null,
    costEur: null,
    hotspot: true,
    throttling: null,
    recurring,
    allowedResellerIds: null,
    ocsId,
    createdAt: at(created),
    ...extra,
  });
  const plans: DPlan[] = [
    template("t-italy", "1262510", "Italy", "SP05", ITALY, 30, 31, monthly(7), -220, { destinationList: "Italy" }),
    template("t-italy-5m", "1262514", "Italy 5 months", "SP05", ITALY, 10, 31, monthly(5), -210, { costEur: 45 }),
    template("t-italy-50", "1262531", "Italy 50GB", "SP05", ITALY, 50, 31, monthly(null), -12, { status: "draft" }),
    template("t-italy-2m", "1262517", "Italy 2 months", "SP05", ITALY, 20, 65, null, -200),
    template("t-orange-50", "1262522", "Orange 50GB", "SP06", ORANGE, 50, 31, monthly(null), -150, { status: "retired" }),
    template("t-orange-spiccia", "1262520", "Orange Spiccia", "SP06", ORANGE, 10, 31, monthly(null), -160),
    // only Nomad Connect may assign it (our "which resellers may sell it")
    template("t-orange-50-6m", "1262527", "Orange 50GB 6 Months", "SP06", ORANGE, 50, 31, monthly(6), -90, { allowedResellerIds: ["r3"] }),
    template("t-enigma", "1262502", "ENIGMA_PLAN", "SP05", ENIGMA, 10, 31, monthly(null), -180),
    template("t-cesare-6m", "1262505", "6 months Cesare", "SP05", ENIGMA, 20, 31, monthly(6), -180),
    template("t-spicce-6m", "1262508", "Schede Spicce 6 mesi", "SP05", ENIGMA, 5, 31, monthly(6), -170),
  ];
  const planById = new Map(plans.map((p) => [p.id, p]));

  const discount = (id: string, resellerId: string, planId: string | null, percent: number, offset: number) => ({
    id,
    resellerId,
    planId,
    percent,
    status: "active" as const,
    createdAt: at(offset),
    effectiveAt: at(offset),
    endedAt: null,
    createdBy: "u-admin",
  });
  const discounts = [discount("d1", "r1", null, 5, -90), discount("d2", "r1", "t-italy-5m", 10, -60), discount("d3", "r3", null, 8, -75), discount("d4", "r5", "t-cesare-6m", 3, -40)];

  // ---- Yesim price list history: two versions inside the last 90 days (some networks up, some down)
  const net = (iso2: string, operator: RegExp) => CATALOGUE.networks.find((n) => n.iso2 === iso2 && operator.test(n.operator) && isPriced(n));
  const change = (n: Network | undefined, pct: number) => (n ? [{ networkId: n.id, oldCost: Math.round((n.costPerMb! / (1 + pct / 100)) * 1e6) / 1e6, newCost: n.costPerMb! }] : []);
  const priceVersions = [
    { version: 12, effectiveFrom: addDays(today, -130), syncedAt: at(-130, 2, 10), changes: [] },
    { version: 13, effectiveFrom: addDays(today, -74), syncedAt: at(-74, 2, 10), changes: [...change(net("IT", /Vodafone/), -4), ...change(net("GR", /./), 6)] },
    {
      version: 14,
      effectiveFrom: addDays(today, -32),
      syncedAt: at(-32, 2, 10),
      changes: [
        ...change(net("IT", /TIM/), 12),
        ...change(net("ES", /Vodafone/), -8),
        ...change(net("AE", /Etisalat/), 18),
        ...change(net("JP", /Docomo/), -6),
        ...change(net("FR", /Orange/), -5),
        ...change(net("TH", /./), 10),
        ...change(net("LK", /./), 7),
        ...change(net("DE", /./), -9),
      ],
    },
  ];

  // ---- markup history: everyone starts at their first markup; two resellers changed since
  const houseRetail = { id: "mh-house-0", resellerId: "house", effectiveAt: at(-300), markupPercent: 25, previousPercent: null, changedAt: at(-300), changedBy: "u-admin", reason: "Starting retail markup" };
  const resellerMarkups = resellers.flatMap((r) => {
    // the starting markup applies from the moment the reseller was added
    const changes: Record<string, { from: number; offset: number; reason: string; first: number }> = {
      r2: { first: 12, from: 15, offset: -50, reason: "Volume agreement renewed" },
      r3: { first: 20, from: 22, offset: -20, reason: "Higher support cost for long-stay customers" },
    };
    const c = changes[r.id];
    const first = { id: `mh-${r.id}-0`, resellerId: r.id, effectiveAt: r.createdAt, markupPercent: c?.first ?? r.markupPercent, previousPercent: null, changedAt: r.createdAt, changedBy: "u-admin", reason: "Starting markup" };
    return c ? [first, { id: `mh-${r.id}-1`, resellerId: r.id, effectiveAt: at(c.offset, 16, 40), markupPercent: c.from, previousPercent: c.first, changedAt: at(c.offset, 16, 40), changedBy: "u-admin", reason: c.reason }] : [first];
  });
  const markupHistory = [houseRetail, ...resellerMarkups];

  const resellerPlans = [
    { id: "rp1", resellerId: "r1", planId: "t-italy-5m", name: "Rome season", description: "Ten GB a month in Italy for five months.", sellingPrice: 19, status: "active" as const, createdAt: at(-80) },
    { id: "rp2", resellerId: "r1", planId: "t-cesare-6m", name: "Europe explorer", description: "Six months across Europe and beyond, renewed monthly.", sellingPrice: 39, status: "active" as const, createdAt: at(-70) },
    { id: "rp3", resellerId: "r1", planId: "t-orange-spiccia", name: "Maldives and beyond", description: "", sellingPrice: 24, status: "inactive" as const, createdAt: at(-110) },
    { id: "rp4", resellerId: "r2", planId: "t-enigma", name: "Blue Europe", description: "Our best seller: renews monthly until the trip ends.", sellingPrice: 22, status: "active" as const, createdAt: at(-150) },
    { id: "rp5", resellerId: "r3", planId: "t-orange-50-6m", name: "Nomad anywhere", description: "", sellingPrice: 79, status: "active" as const, createdAt: at(-60) },
  ];

  const settings = {
    defaultMarkupPercent: 25,
    retailMarkupPercent: 25,
    spreadWarningRatio: 3,
    creditStopThreshold: 0,
    watermark: { statement: true, receipt: true, invoice: true, usage_report: true, price_list: true },
    priceListUpdateMethod: "sync" as "sync" | "csv_import",
    taxWording: "Prices exclude VAT. Telecommunication services supplied under the reverse charge where applicable.",
    lowStockThreshold: 20,
    supplierRunwayWarnDays: 14,
    supplierRunwayCriticalDays: 7,
    stockRunwayWarnDays: 7,
    stockRunwayCriticalDays: 3,
    unusualUsageMultiple: 3,
    dailySaleLimit: 50,
    saleCap: 500,
    freeStock: 57,
    freeStockBySponsor: { SP05: 41, SP06: 16 },
    templatesSyncedAt: new Date(now.getTime() - 95 * 60000).toISOString(),
    templateWriteMethod: "api" as "api" | "ocs_portal",
  };

  const s: DState = {
    schema: SCHEMA_VERSION,
    seededOn: today,
    seededAt: now.toISOString(),
    session: { userId: null, pendingMfaUserId: null },
    seq: 0,
    settings,
    salesToday: { date: today, count: 12, capUsed: 183 },
    staffRoles,
    users,
    resellers,
    customers,
    plans,
    builtZones: [],
    resellerPlans,
    discounts,
    esims: [],
    packages: [],
    renewals: [],
    orders: [],
    wallets: [
      { id: "w-house", kind: "house", resellerId: null, balance: 0, outstanding: 0, stoppedAt: null, alertedLevel: "ok" },
      ...resellers.map((r) => ({ id: `w-${r.id}`, kind: "reseller" as const, resellerId: r.id, balance: 0, outstanding: 0, stoppedAt: null, alertedLevel: "ok" as const })),
    ],
    creditEvents: [],
    ledger: [],
    topups: [],
    notifications: [],
    audit: [],
    usage: {},
    lateDays: { r2: [addDays(today, -3)] },
    priceVersions,
    costOverrides: {},
    markupHistory,
    supplier: { deposits: [], reportedBalance: 0, reportedAt: now.toISOString(), tolerance: 5 },
    alerts: [],
    creditNotify: defaultNotificationSettings(["u-admin"]),
    resellerNotify: {
      // Lanka Roam: two extra addresses (one mistyped, so its emails bounce), an early warning at €150,
      // and Ishara (wallet access) reads Low in the app only
      r1: {
        rules: null,
        recipients: null,
        extraEmails: ["accounts@lankaroam.example", "finance@lankaroam.exmaple"],
        personalThreshold: { kind: "amount", value: 150 },
        language: "en",
        userChannels: { "u-ishara": { low: { email: false, inApp: true } } },
        overriddenAt: null,
        overriddenBy: null,
      },
      // Coral Bay: seasonal, so earlier warnings (higher amounts, more days), and Kasun from support hears about Low too
      r4: {
        rules: { low: { percent: 30, amount: 100, days: 5 }, critical: { percent: 15, amount: 40, days: 2 } },
        recipients: { ...defaultRecipients(["u-admin"]), low: { owner: true, assistants: true, extraEmails: true, staffUserIds: ["u-support"] } },
        extraEmails: [],
        personalThreshold: null,
        language: "en",
        userChannels: {},
        overriddenAt: at(-20, 15, 5),
        overriddenBy: "u-admin",
      },
    },
    sentNotifications: [],
    alertRules: [
      { id: "rule-80", thresholdPercent: 80, action: "notify", enabled: true, createdAt: at(-200, 10), createdBy: "u-admin", updatedAt: at(-200, 10) },
      { id: "rule-100", thresholdPercent: 100, action: "auto_suspend", enabled: true, createdAt: at(-200, 10, 5), createdBy: "u-admin", updatedAt: at(-90, 15, 30) },
    ],
    stockDeliveries: [],
    jobRuns: {},
    mfaSetup: null,
    resetTokens: [],
    invitations: [],
  };

  const walletOf = (resellerId: string | null) => (resellerId ? `w-${resellerId}` : "w-house");
  const buyerOf = (resellerId: string | null): Buyer => (resellerId ? { kind: "reseller", resellerId } : { kind: "house" });
  const userFor = (resellerId: string | null) =>
    resellerId ? (rng.chance(0.25) && resellerId === "r1" ? "u-sahan" : `u-${resellerId}`) : rng.chance(0.6) ? "u-support" : "u-admin";

  // -------------------------------------------------------- eSIMs and plans
  const newIccid = () => {
    const body = `893720401${rng.digits(9)}`;
    return body + luhn(body);
  };
  const newCode = () => {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const part = (n: number) => Array.from({ length: n }, () => A[rng.int(0, A.length - 1)]).join("");
    return `${part(4)}-${part(4)}-${part(4)}-${part(4)}`;
  };

  type PlanStory = "active" | "pending" | "expired" | "deleted";

  /** Adds a package with its order and usage. `start` = first day of use (offset), null = not started. */
  const addPackage = (
    e: DEsim,
    plan: DPlan,
    opts: { start: number | null; created: number; story: PlanStory; type: DOrder["type"]; network?: Network; renewal?: { id: string; index: number } },
  ) => {
    const buyer = buyerOf(e.resellerId);
    // the trip is planned once the number of usage days is known (below)
    let legs = opts.network ? [{ from: 0, networkId: opts.network.id, altNetworkId: null as string | null }] : null;
    const expectedCost = expectedCostFor(s, plan, buyer);
    const limitMb = plan.dataBytes / BYTES.MB;
    const pkgId = id("pk");
    const orderId = id("o");
    // (an id used to be drawn here for the package's hold; kept so every later id stays the same)
    id("h");
    const activation = opts.story === "pending" ? (rng.chance(0.85) ? "first_use" : "date") : rng.weighted([["first_use", 65], ["now", 30], ["date", 5]] as const);
    const createdAt = at(opts.created, rng.int(8, 20), rng.int(0, 59));
    let state: DPackage["state"] = "pending_activation";
    let startedAt: string | null = null;
    let expiresAt: string | null = null;

    if (opts.start !== null) {
      startedAt = at(opts.start, rng.int(6, 22), rng.int(0, 59));
      expiresAt = at(opts.start + plan.validityDays, 23, 59);
      // a deleted plan stops using data on the day it was deleted
      const deletedOn = opts.story === "deleted" ? Math.min(0, opts.start + rng.int(1, 5)) : null;
      const lastDay = Math.min(opts.start + plan.validityDays - 1, 0, deletedOn ?? 0);
      const days = lastDay - opts.start + 1;
      const mb: number[] = [];
      let total = 0;
      // travellers use most of their plan; heavy users run out before it ends
      const intensity = rng.float(0.7, 1.9);
      for (let d = 0; d < days; d++) {
        // a traveller's typical day stays under ~600 MB even on a big plan (Orange 50GB)
        const want = rng.chance(0.12) ? 0 : Math.min(limitMb / plan.validityDays, 600) * intensity * rng.float(0.3, 1.7);
        const v = Math.max(0, Math.min(want, limitMb - total));
        const rounded = Math.round(v * 10) / 10;
        mb.push(rounded);
        total += rounded;
      }
      s.usage[pkgId] = { start: addDays(today, opts.start), mb } satisfies DUsage;
      legs ??= planTrip(rng, plan, days);
      const depleted = total >= limitMb - 0.05;
      state = opts.story === "deleted" ? "deleted" : opts.start + plan.validityDays <= 0 ? (depleted ? "depleted" : "expired") : depleted ? "depleted" : "active";
      if (deletedOn !== null) expiresAt = at(deletedOn, 12);
    }

    // not started yet: where it will be used
    legs ??= planTrip(rng, plan, 1);
    const current = legs[legs.length - 1]!;
    const pkg: DPackage = {
      id: pkgId,
      esimId: e.id,
      orderId,
      planId: plan.id,
      resellerPlanId: null,
      name: plan.name,
      activation,
      activationDate: activation === "date" ? at(opts.start ?? opts.created + 3, 9) : null,
      startedAt,
      expiresAt,
      limitBytes: plan.dataBytes,
      state,
      adminBlocked: false,
      networkId: current.networkId,
      altNetworkId: current.altNetworkId,
      ...(legs.length > 1 ? { legs } : {}),
      renewalId: opts.renewal?.id ?? null,
      renewalIndex: opts.renewal?.index ?? null,
      chargedFinal: 0,
      chargedEstimated: 0,
      createdAt,
    };
    const order: DOrder = {
      id: orderId,
      type: opts.type,
      esimId: e.id,
      packageId: pkgId,
      planId: plan.id,
      resellerId: e.resellerId,
      userId: userFor(e.resellerId),
      status: "completed",
      expectedCost,
      failureReason: null,
      idempotencyKey: null,
      retailAmount: e.resellerId === null && rng.chance(0.5) ? Math.round(expectedCost * 1.4 + 8) : null,
      createdAt,
    };
    s.packages.push(pkg);
    s.orders.push(order);
    // charges come from the rated usage lines (the same rating every page uses)
    const charged = packageCharges(s, pkg);
    pkg.chargedFinal = charged.final;
    pkg.chargedEstimated = charged.estimated;
    return { pkg, order };
  };

  const newEsim = (resellerId: string | null, created: number, sponsor: DEsim["sponsor"]): DEsim => {
    const own = customers.filter((c) => c.resellerId === resellerId);
    const e: DEsim = {
      id: id("e"),
      iccid: newIccid(),
      sponsor,
      status: "ACTIVE",
      suspendedBy: null,
      installStatus: "installed",
      installStatusRaw: null,
      resellerId,
      customerId: own.length && rng.chance(0.8) ? rng.pick(own).id : null,
      activationCode: newCode(),
      smdpAddress: SMDP_ADDRESS,
      createdAt: at(created, rng.int(8, 20), rng.int(0, 59)),
      lastActivityAt: null,
    };
    s.esims.push(e);
    return e;
  };

  const TEMPLATE_WEIGHTS = [
    // Italy 50GB is a Draft: never sold
    ["t-italy", 3], ["t-italy-5m", 3], ["t-italy-2m", 2],
    ["t-enigma", 5], ["t-cesare-6m", 5], ["t-spicce-6m", 4],
    ["t-orange-spiccia", 3], ["t-orange-50", 1], ["t-orange-50-6m", 1],
  ] as const;
  // eSIMs sold in the last 90 days, per buyer (null = direct sales)
  // fewer eSIMs than one-off packages would need: each recurring series adds a package a month
  const COUNTS: [string | null, number][] = [[null, 16], ["r2", 290], ["r1", 235], ["r3", 125], ["r5", 8], ["r4", 6], ["r6", 4]];
  const mayAssign = (plan: DPlan, owner: string | null) => !plan.allowedResellerIds || (owner !== null && plan.allowedResellerIds.includes(owner));

  /** A user of the owner stopped a series (or the admin). */
  const stopper = (owner: string | null) => (owner ? `u-${owner}` : "u-admin");

  /**
   * A recurring template on one eSIM: a new package each period, contiguous,
   * each with its own order (the first "new_esim", then "renewal").
   * Packages before the 90-day window aren't kept, but they still count in
   * the series (the newest is number `k + 1`).
   */
  const addSeries = (owner: string | null, plan: DPlan, story: PlanStory, quiet: boolean) => {
    const period = periodDays(plan.recurring!, plan.validityDays);
    const total = plan.recurring!.renewals;
    const maxK = Math.max(0, (total ?? 5) - 1);
    let k: number;
    let curStart: number | null;
    if (story === "pending") {
      k = 0;
      curStart = null;
    } else if (story === "active") {
      k = rng.int(0, Math.min(maxK, 4));
      curStart = -rng.int(0, Math.min(period - 1, 20));
    } else if (story === "deleted") {
      k = rng.int(0, Math.min(maxK, 2));
      curStart = -rng.int(0, Math.min(period - 1, 20));
    } else {
      // ended: all its packages used, or stopped early by the owner
      k = total !== null && rng.chance(0.6) ? total - 1 : rng.int(0, Math.min(maxK, 3));
      curStart = -(period + rng.int(1, quiet ? 25 : 30));
    }
    const first = curStart === null ? -rng.int(0, 12) : curStart - k * period;
    const e = newEsim(owner, curStart === null ? first : first - rng.int(0, 2), plan.sponsor);
    const finishedAll = total !== null && k + 1 >= total;
    const status: DRenewal["status"] = story === "active" ? (finishedAll ? "finished" : "running") : story === "pending" ? "running" : story === "expired" && finishedAll ? "finished" : "stopped";
    const r: DRenewal = {
      id: id("rn"),
      esimId: e.id,
      planId: plan.id,
      resellerId: owner,
      total,
      created: k + 1,
      status,
      nextOn: status === "running" && curStart !== null ? addDays(today, curStart + period) : null,
      stoppedAt: status === "stopped" ? at(Math.min(0, (curStart ?? 0) + (story === "deleted" ? 1 : period - rng.int(1, 10))), 15, 10) : null,
      stoppedBy: status === "stopped" ? stopper(owner) : null,
    };
    s.renewals.push(r);
    for (let j = 0; j <= k; j++) {
      const start = curStart === null ? null : curStart - (k - j) * period;
      if (start !== null && start < -(DAYS - 1)) continue;
      addPackage(e, plan, {
        start,
        created: start === null ? first : j === 0 ? start - rng.int(0, 2) : start,
        story: j === k ? story : "expired",
        type: j === 0 ? "new_esim" : "renewal",
        renewal: { id: r.id, index: j + 1 },
      });
    }
    return e;
  };

  for (const [owner, count] of COUNTS) {
    for (let i = 0; i < count; i++) {
      // r4, r5 and r6 have no running packages of their own (quiet, out of credit, suspended)
      const quiet = owner === "r4" || owner === "r5" || owner === "r6";
      const lastStory: PlanStory = quiet ? "expired" : rng.weighted([["active", 47], ["pending", 9], ["expired", 39], ["deleted", 5]] as const);
      const weights = TEMPLATE_WEIGHTS.filter(([id]) => mayAssign(planById.get(id)!, owner));
      const firstPlan = planById.get(rng.weighted(weights))!;
      if (firstPlan.recurring) {
        addSeries(owner, firstPlan, lastStory, quiet);
        continue;
      }
      // a template that doesn't renew: one to three packages assigned one after another
      const n = rng.weighted([[1, 60], [2, 30], [3, 10]] as const);
      const chosen = Array.from({ length: n }, () => firstPlan);
      // timeline from the last package backwards
      const starts: (number | null)[] = [];
      const created: number[] = [];
      let next: number | null = null;
      for (let k = n - 1; k >= 0; k--) {
        const plan = chosen[k]!;
        const v = plan.validityDays;
        let start: number | null;
        if (k === n - 1) {
          if (lastStory === "pending") start = null;
          else if (lastStory === "expired") start = -(v + rng.int(1, quiet ? 25 : 30));
          else start = -rng.int(0, Math.min(v - 1, 20));
        } else {
          start = (next ?? 0) - v - rng.int(1, 12);
        }
        if (start !== null && start < -(DAYS - 1)) break;
        starts.unshift(start);
        created.unshift(start === null ? -rng.int(0, 12) : start - rng.int(0, 2));
        if (start !== null) next = start;
      }
      if (starts.length === 0) {
        starts.push(-(DAYS - 1) + rng.int(0, 10));
        created.push(starts[0]! - 1);
        chosen.splice(0, chosen.length - 1);
      }
      const used = chosen.slice(chosen.length - starts.length);
      const e = newEsim(owner, Math.min(...created), firstPlan.sponsor);
      used.forEach((plan, k) => {
        const story: PlanStory = k === used.length - 1 ? lastStory : "expired";
        addPackage(e, plan, { start: starts[k]!, created: created[k]!, story, type: k === 0 ? "new_esim" : "add_plan" });
      });
    }
  }

  const pkgsOf = (esimId: string) => s.packages.filter((p) => p.esimId === esimId);
  const esimsOf = (resellerId: string | null) => s.esims.filter((e) => e.resellerId === resellerId);

  // ---------------------------------------------------------------- stories
  // r1: a renewal created today (Italy 5 months, month 3 of 5, not started) and a new eSIM sold yesterday, not installed yet
  {
    const plan = planById.get("t-italy-5m")!;
    const e = newEsim("r1", -64, plan.sponsor);
    const r: DRenewal = { id: id("rn"), esimId: e.id, planId: plan.id, resellerId: "r1", total: 5, created: 3, status: "running", nextOn: null, stoppedAt: null, stoppedBy: null };
    s.renewals.push(r);
    addPackage(e, plan, { start: -62, created: -63, story: "expired", type: "new_esim", renewal: { id: r.id, index: 1 } });
    addPackage(e, plan, { start: -31, created: -31, story: "expired", type: "renewal", renewal: { id: r.id, index: 2 } });
    const { pkg } = addPackage(e, plan, { start: null, created: 0, story: "pending", type: "renewal", renewal: { id: r.id, index: 3 } });
    pkg.activation = "first_use";
    pkg.activationDate = null;
  }
  {
    const e = newEsim("r1", -1, planById.get("t-italy-2m")!.sponsor);
    e.installStatus = "not_installed";
    const { pkg } = addPackage(e, planById.get("t-italy-2m")!, { start: null, created: -1, story: "pending", type: "new_esim" });
    pkg.activation = "first_use";
    pkg.activationDate = null;
  }
  // r2: a plan blocked by an admin
  {
    const p = s.packages.find((x) => x.state === "active" && s.esims.find((e) => e.id === x.esimId)?.resellerId === "r2")!;
    p.adminBlocked = true;
  }
  // r5: an Orange 50GB eSIM used heavily on an expensive network ran the credit out three days ago: every
  // r5 eSIM stopped (the ledger walk below), the rest of that day's usage is outstanding, and the series is paused
  {
    const e = newEsim("r5", -12, "SP06");
    const rn: DRenewal = { id: id("rn"), esimId: e.id, planId: "t-orange-50", resellerId: "r5", total: null, created: 1, status: "running", nextOn: addDays(today, 21), stoppedAt: null, stoppedBy: null };
    s.renewals.push(rn);
    const expensive = zoneNetworks("z-orange").find((n) => n.iso2 === "ID" && (n.costPerMb ?? 0) > 0.05) ?? zoneNetworks("z-orange").filter(isPriced).sort((a, b) => b.costPerMb! - a.costPerMb!)[0]!;
    const { pkg } = addPackage(e, planById.get("t-orange-50")!, { start: -10, created: -11, story: "active", type: "new_esim", network: expensive, renewal: { id: rn.id, index: 1 } });
    pkg.state = "active";
    pkg.altNetworkId = null;
    // heavy use on an expensive network: about €334 in eight days; nothing since the stop
    const price = buyerPricePerMb(s, { kind: "reseller", resellerId: "r5" }, expensive, pkg.planId)!;
    const u = s.usage[pkg.id]!;
    const per = 334.4 / price / (u.mb.length - 3);
    u.mb = u.mb.map((_, i) => (i >= u.mb.length - 3 ? 0 : Math.round(per * 10) / 10));
    const charged = packageCharges(s, pkg);
    pkg.chargedFinal = charged.final;
    pkg.chargedEstimated = charged.estimated;
  }

  // r3: a hotspot user in Dubai: about 2.2 GB a day for three weeks on Orange 50GB 6 Months, several times
  // the template's median (the dashboard's "Unusual" badge); the first of its six monthly packages
  {
    const plan = planById.get("t-orange-50-6m")!;
    const e = newEsim("r3", -21, plan.sponsor);
    e.label = "Hotspot";
    const rn: DRenewal = { id: id("rn"), esimId: e.id, planId: plan.id, resellerId: "r3", total: 6, created: 1, status: "running", nextOn: addDays(today, -20 + periodDays(plan.recurring!, plan.validityDays)), stoppedAt: null, stoppedBy: null };
    s.renewals.push(rn);
    const uae = zoneNetworks(plan.zoneId).filter(isPriced).filter((n) => n.iso2 === "AE").sort((a, b) => a.costPerMb! - b.costPerMb!)[0]!;
    const { pkg } = addPackage(e, plan, { start: -20, created: -21, story: "active", type: "new_esim", network: uae, renewal: { id: rn.id, index: 1 } });
    pkg.altNetworkId = null;
    pkg.state = "active";
    s.usage[pkg.id]!.mb = s.usage[pkg.id]!.mb.map((_, i) => 2000 + ((i * 7) % 5) * 90);
  }

  // ------------------------------------------------------- eSIM statuses
  const allR = s.esims.filter((e) => e.resellerId === "r1" || e.resellerId === "r2");
  const pool = allR.filter((e) => pkgsOf(e.id).every((p) => p.state !== "pending_activation"));
  const take = (n: number, from: DEsim[]) => from.splice(0, n);
  const shuffled = [...pool].sort(() => 0).filter((_, i) => i % 3 === 1);
  take(5, shuffled).forEach((e) => {
    e.status = "SUSPENDED";
    e.suspendedBy = "reseller";
  });
  take(3, shuffled).forEach((e) => {
    e.status = "SUSPENDED";
    e.suspendedBy = "admin";
  });
  {
    // the 100% rule suspends an eSIM whose plan really used all its data
    const i = Math.max(0, shuffled.findIndex((e) => pkgsOf(e.id).some((p) => p.state === "depleted")));
    const [e] = shuffled.splice(i, 1);
    if (e) {
      e.status = "SUSPENDED";
      e.suspendedBy = "rule";
    }
  }
  const directPool = esimsOf(null).filter((e) => pkgsOf(e.id).every((p) => p.state !== "active" && p.state !== "pending_activation"));
  take(2, directPool).forEach((e) => {
    e.status = "END_OF_LIFE";
    pkgsOf(e.id).forEach((p) => (p.state = p.state === "expired" || p.state === "depleted" ? p.state : "deleted"));
  });
  take(1, directPool).forEach((e) => (e.status = "INACTIVE"));

  // install statuses and last activity
  for (const e of s.esims) {
    const pk = pkgsOf(e.id);
    const started = pk.filter((p) => p.startedAt);
    const lastUse = started
      .map((p) => {
        const u = s.usage[p.id];
        if (!u) return null;
        const lastIdx = u.mb.map((v, i) => (v > 0 ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
        return lastIdx >= 0 ? addDays(u.start, lastIdx) : null;
      })
      .filter((x): x is string => !!x)
      .sort()
      .pop();
    const lastAt = lastUse ? new Date(`${lastUse}T${String(rng.int(8, 22)).padStart(2, "0")}:${String(rng.int(0, 59)).padStart(2, "0")}:00+05:30`) : null;
    // today's activity can't be later than now
    e.lastActivityAt = lastAt ? new Date(Math.min(lastAt.getTime(), now.getTime() - rng.int(4, 90) * 60000)).toISOString() : null;
    if (!started.length) e.installStatus = rng.weighted([["not_installed", 6], ["downloaded", 3]] as const) as InstallStatus;
    else e.installStatus = rng.weighted([["installed", 5], ["enabled", 4], ["disabled", 1]] as const) as InstallStatus;
  }
  const odd = s.esims.find((e) => e.resellerId === "r2" && e.installStatus === "downloaded") ?? s.esims.find((e) => e.installStatus === "not_installed")!;
  odd.installStatus = "unknown";
  odd.installStatusRaw = "Pending-Download-Retry";

  // supplier identifiers, device, labels and support settings: from their own random
  // stream, so the rest of the seed (usage, money) stays exactly the same
  {
    const r2 = createRng(SEED + 4242);
    const LABELS = [
      "Italy trip", "Company phone 3", "Work iPad", "Honeymoon", "Backup phone", "Europe tour", "Field team 2", "Kids' tablet", "Conference",
      "Summer in Spain", "Dubai expo", "Company phone 7", "Site visit", "Field team 4", "Second phone", "Ski week", "Family trip", "Roadshow",
      "Tablet", "Office router", "Morocco tour", "Company phone 12", "Study abroad", "Sales team 1",
    ];
    for (const e of s.esims) {
      e.simName = `${e.sponsor}_${e.iccid.slice(-8)}`;
      e.subscriberId = String(r2.int(100000000, 999999999));
      e.imsi = `23450${r2.digits(10)}`;
      e.msisdn = r2.chance(0.35) ? `+447${r2.digits(9)}` : null;
      const reported = e.installStatus !== "not_installed";
      e.eid = reported ? `8904903200${r2.digits(22)}` : null;
      const imeiBody = `35${r2.digits(12)}`;
      e.imei = reported && e.installStatus !== "downloaded" ? imeiBody + luhn(imeiBody) : null;
      // a label set by a story (the hotspot) stays; the draw still happens so the other eSIMs keep theirs
      const label = r2.chance(0.2) ? r2.pick(LABELS) : null;
      e.label = e.label ?? label;
      e.refreshedAt = e.lastActivityAt;
      e.support = { speedLimitKbps: null, speedChange: null, dataEnabled: true, dataChange: null, lastSms: null };
    }
    // one eSIM support slowed down for a customer who asked to save data
    const slowed = s.esims.find((e) => e.status === "ACTIVE" && e.resellerId === "r1" && e.installStatus === "enabled");
    if (slowed?.support) slowed.support.speedChange = { at: at(-3, 15, 20), by: "u-support", reason: "Customer asked to save data while roaming" };
    if (slowed?.support) slowed.support.speedLimitKbps = 1024;
  }

  // ---------------------------------------------------------------- orders
  const failed = (resellerId: string | null, planId: string, created: number, reason: string) => {
    s.orders.push({
      id: id("o"),
      type: "new_esim",
      esimId: null,
      packageId: null,
      planId,
      resellerId,
      userId: userFor(resellerId),
      status: "failed",
      expectedCost: expectedCostFor(s, planById.get(planId)!, buyerOf(resellerId)),
      failureReason: reason,
      idempotencyKey: null,
      retailAmount: null,
      createdAt: at(created, rng.int(9, 19), rng.int(0, 59)),
    });
  };
  failed("r2", "t-enigma", -21, "The supplier rejected the request. Nothing was charged.");
  failed("r3", "t-orange-spiccia", -14, "The supplier did not answer in time. Nothing was charged.");
  failed(null, "t-italy-5m", -9, "The supplier rejected the request. Nothing was charged.");
  failed("r1", "t-italy", -33, "No free eSIM was available. Nothing was charged.");
  s.orders.push({
    id: "o-verify",
    type: "new_esim",
    esimId: null,
    packageId: null,
    planId: "t-italy-5m",
    resellerId: "r2",
    userId: "u-r2",
    status: "needs_check",
    expectedCost: expectedCostFor(s, planById.get("t-italy-5m")!, buyerOf("r2")),
    failureReason: null,
    idempotencyKey: null,
    retailAmount: null,
    createdAt: new Date(now.getTime() - 50 * 60000).toISOString(),
  });
  for (const [r, plan, created] of [["r3", "t-cesare-6m", -46], ["r1", "t-orange-50", -27]] as const)
    s.orders.push({
      id: id("o"),
      type: "add_plan",
      esimId: esimsOf(r)[0]?.id ?? null,
      packageId: null,
      planId: plan,
      resellerId: r,
      userId: `u-${r}`,
      status: "cancelled",
      expectedCost: expectedCostFor(s, planById.get(plan)!, buyerOf(r)),
      failureReason: "Cancelled before the package was created.",
      idempotencyKey: null,
      retailAmount: null,
      createdAt: at(created, 11),
    });

  // ------------------------------------------------------ re-rate
  // estimated days are priced at the eSIM's last known network, which only settles once every package and
  // its usage are in: re-rate every package so the stored charges match what every page computes
  forgetLastNetworks(s);
  for (const p of s.packages) {
    if (!s.usage[p.id]) continue;
    const c = packageCharges(s, p);
    p.chargedFinal = c.final;
    p.chargedEstimated = c.estimated;
  }

  // ------------------------------------------------------ ledger and top-ups
  const ledger: DLedger[] = [];

  // usage charges per wallet per day: the sum of the rated package-day charges (cents). The ledger keeps the
  // day's total per wallet; the transactions list shows it per eSIM from the same lines (lib/api/wallets.demo).
  const chargesByWallet = new Map<string, number[]>();
  forEachPackageDay(s, (_p, date, _lines, charge, owner) => {
    const w = walletOf(owner);
    const arr = chargesByWallet.get(w) ?? new Array<number>(DAYS).fill(0);
    const idx = daysBetween(today, date) + DAYS - 1;
    if (idx >= 0 && idx < DAYS) arr[idx]! = round2(arr[idx]! + charge);
    chargesByWallet.set(w, arr);
  });
  /*
   * Where each wallet's credit ends, given the usage in its last top-up window
   * (`last`): r1 Critical (6% of its last top-up), r3 Low (18%), r5 ran out
   * three days ago with €14.40 of that day's usage outstanding; the rest OK.
   */
  const TARGET_CREDIT: Record<string, (last: number) => number> = {
    "w-house": () => 2480,
    "w-r1": (x) => round2((0.06 * x) / 0.94),
    "w-r2": () => 1240,
    "w-r3": (x) => round2((0.18 * x) / 0.82),
    "w-r4": () => 120,
    "w-r5": () => -14.4,
    "w-r6": () => 85,
  };
  let receiptSeq = 0;

  for (const [wi, w] of s.wallets.entries()) {
    // top-ups every 10–12 days, staggered per wallet
    // (the first one on the first seeded day, so no charge comes before it)
    const TOPUP_DAYS: number[] = [-(DAYS - 1)];
    for (let d = -80 + ((wi * 3) % 7); d <= -3; d += 10 + (wi % 3)) TOPUP_DAYS.push(d);
    const charges = (chargesByWallet.get(w.id) ?? new Array<number>(DAYS).fill(0)).map((v) => round2(v));
    const totalCharges = charges.reduce((a, b) => a + b, 0);
    const windows = TOPUP_DAYS.map((d, i) => [d, TOPUP_DAYS[i + 1] ?? 1] as const);
    const windowSums = windows.map(([from, to]) => {
      let sum = 0;
      for (let d = from; d < to; d++) sum += charges[d + DAYS - 1] ?? 0;
      return sum;
    });
    // round top-ups up to €10; if that leaves too little for the last one, use exact amounts.
    // The last top-up = the credit we end with + what the last window still has to cover.
    const target = TARGET_CREDIT[w.id] ?? (() => 100);
    const lastFor = (a: number[]) => {
      const rest = round2(totalCharges - a.slice(0, -1).reduce((x, y) => x + y, 0));
      return round2(target(rest) + rest);
    };
    let amounts = windowSums.map((sum) => Math.ceil((sum * 1.02) / 10) * 10);
    // (a euro over each window, so the credit never touches zero between top-ups)
    if (lastFor(amounts) < 10) amounts = windowSums.map((sum) => (sum > 0 ? Math.ceil(sum) + 1 : 0));
    // Nomad Connect ran out once, about three weeks ago: that top-up was a little short, the wallet stopped on
    // the evening before the next one, which paid the outstanding usage first and resumed everything
    if (w.id === "w-r3")
      for (let k = amounts.length - 3; k > 0; k--) {
        const [from, to] = windows[k]!;
        const lastDay = charges[to - 1 + DAYS - 1] ?? 0;
        if (lastDay <= 15) continue;
        const before = amounts.slice(0, k).reduce((a, b) => a + b, 0) - charges.slice(0, from + DAYS - 1).reduce((a, b) => a + b, 0);
        amounts[k] = Math.floor((windowSums[k]! - before - lastDay * 0.3) / 10) * 10;
        amounts[k + 1] = Math.ceil((windowSums[k + 1]! * 1.02 + lastDay) / 10) * 10;
        break;
      }
    amounts[amounts.length - 1] = lastFor(amounts);

    // walk the days in order with the credit rules: usage is taken from the credit; at the stop threshold
    // the wallet stops and the rest is outstanding; a top-up pays the outstanding amount first, then resumes
    let balance = 0;
    let outstanding = 0;
    let stoppedAt: string | null = null;
    const events: { day: number; kind: "topup" | "charge"; amount: number; i?: number }[] = [];
    TOPUP_DAYS.forEach((d, i) => amounts[i]! > 0 && events.push({ day: d, kind: "topup", amount: amounts[i]!, i }));
    charges.forEach((c, idx) => c > 0 && events.push({ day: idx - (DAYS - 1), kind: "charge", amount: c }));
    events.sort((a, b) => a.day - b.day || (a.kind === "topup" ? -1 : 1));
    for (const ev of events) {
      if (ev.kind === "topup") {
        balance = round2(balance + ev.amount);
        const created = at(ev.day, 11, 20);
        let reference: string;
        if (w.kind === "house") {
          reference = `DEP-${String(ev.i! + 1).padStart(3, "0")}`;
          ledger.push({ id: id("l"), walletId: w.id, type: "deposit", amount: ev.amount, balanceAfter: balance, reference, description: "Deposit to the house wallet", estimated: null, createdAt: created });
        } else {
          reference = `RC-${today.slice(0, 4)}-${String(++receiptSeq).padStart(4, "0")}`;
          const paid = round2(Math.min(outstanding, balance));
          const t: DTopup = {
            id: id("t"),
            resellerId: w.resellerId!,
            walletId: w.id,
            amount: ev.amount,
            paymentReference: `BT${rng.digits(8)}`,
            note: "",
            status: "approved",
            requestedBy: `u-${w.resellerId}`,
            createdAt: at(ev.day - 1, 15, 10),
            decidedAt: created,
            decidedBy: "u-admin",
            decisionNote: null,
            receiptNumber: reference,
            outstandingPaid: paid,
            resumed: stoppedAt !== null,
          };
          s.topups.push(t);
          ledger.push({ id: id("l"), walletId: w.id, type: "topup", amount: ev.amount, balanceAfter: balance, reference, description: "Wallet top-up (bank transfer)", estimated: null, createdAt: created });
        }
        if (outstanding > 0) {
          const paid = round2(Math.min(outstanding, balance));
          outstanding = round2(outstanding - paid);
          balance = round2(balance - paid);
          ledger.push({ id: id("l"), walletId: w.id, type: "outstanding_recovery", amount: -paid, balanceAfter: balance, reference, description: "Outstanding amount paid", estimated: null, createdAt: created });
        }
        if (stoppedAt && outstanding <= 0 && balance > settings.creditStopThreshold) {
          s.creditEvents.push({ id: id("ce"), walletId: w.id, kind: "resumed", at: created, esimIds: [], credit: balance, reference });
          stoppedAt = null;
        }
      } else {
        const date = addDays(today, ev.day);
        const est = ev.day >= -1 || (s.lateDays[w.resellerId ?? "house"] ?? []).includes(date);
        const created = at(ev.day, 23, 50);
        const charged = stoppedAt ? 0 : round2(Math.min(ev.amount, Math.max(0, balance)));
        const owed = round2(ev.amount - charged);
        if (charged > 0) {
          balance = round2(balance - charged);
          ledger.push({ id: id("l"), walletId: w.id, type: "usage_charge", amount: -charged, balanceAfter: balance, reference: `UC-${date}`, description: `Data usage on ${date}`, estimated: est, createdAt: created });
        }
        if (owed > 0) {
          outstanding = round2(outstanding + owed);
          ledger.push({ id: id("l"), walletId: w.id, type: "usage_outstanding", amount: -owed, balanceAfter: balance, reference: `UC-${date}`, description: `Data usage on ${date}: recorded as outstanding (credit stopped)`, estimated: est, createdAt: created });
        }
        if (!stoppedAt && balance <= settings.creditStopThreshold) {
          stoppedAt = created;
          s.creditEvents.push({ id: id("ce"), walletId: w.id, kind: "stopped", at: created, esimIds: [], credit: balance, reference: `UC-${date}` });
        }
      }
    }
    w.balance = round2(balance);
    w.outstanding = round2(outstanding);
    w.stoppedAt = stoppedAt;
  }
  ledger.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  s.ledger = ledger;
  // who each stop reached: the wallet's eSIMs with a running package (r5's, stopped three days ago)
  for (const ev of s.creditEvents) ev.esimIds = liveEsimsOf(s, s.wallets.find((w) => w.id === ev.walletId)!);
  for (const w of s.wallets) w.alertedLevel = creditStatus(s, w);

  // ---- our prepaid account at Yesim: deposits, and the balance Yesim reports (a late report makes a small difference)
  let yesimCost = 0;
  forEachPackageDay(s, (_p, _d, lines) => lines.forEach((l) => (yesimCost += l.cost)));
  // each deposit covers the cost until the next one, in round €500s; the last leaves about €5,000
  const costByOffset = new Map<number, number>();
  forEachPackageDay(s, (_p, d, lines) => {
    const o = daysBetween(today, d);
    costByOffset.set(o, (costByOffset.get(o) ?? 0) + lines.reduce((a, l) => a + l.cost, 0));
  });
  const DEPOSIT_DAYS = [-95, -62, -30, -8];
  const depositPlan: [number, number][] = DEPOSIT_DAYS.map((d, i) => {
    const until = DEPOSIT_DAYS[i + 1] ?? 1;
    let cost = 0;
    for (const [o, c] of costByOffset) if (o >= d && o < until) cost += c;
    return [d, Math.ceil((cost + 400) / 500) * 500];
  });
  const lastDeposit = depositPlan[depositPlan.length - 1]!;
  lastDeposit[1] = Math.ceil((yesimCost + 4800 - depositPlan.slice(0, -1).reduce((a, [, x]) => a + x, 0)) / 500) * 500;
  s.supplier.deposits = depositPlan.map(([offset, amount], i) => ({ id: `sd${i + 1}`, date: addDays(today, offset), amount, reference: `YS-DEP-${String(i + 1).padStart(3, "0")}` }));
  const implied = depositPlan.reduce((a, [, amount]) => a + amount, 0) - yesimCost;
  s.supplier.reportedBalance = round2(implied - 3.82);
  s.supplier.reportedAt = new Date(now.getTime() - 35 * 60000).toISOString();

  // more top-up requests: pending (the stopped reseller's, which resumes its eSIMs once approved), rejected, cancelled
  s.topups.push(
    { id: "t-pending-r5", resellerId: "r5", walletId: "w-r5", amount: 400, paymentReference: "BT40221873", note: "Transfer sent this morning.", status: "pending", requestedBy: "u-r5", createdAt: new Date(now.getTime() - 2 * 3600000).toISOString(), decidedAt: null, decidedBy: null, decisionNote: null, receiptNumber: null, outstandingPaid: null, resumed: null },
    { id: id("t"), resellerId: "r3", walletId: "w-r3", amount: 500, paymentReference: "BT11930455", note: "", status: "rejected", requestedBy: "u-r3", createdAt: at(-6, 16), decidedAt: at(-5, 10), decidedBy: "u-admin", decisionNote: "Payment not received. Please check the bank reference.", receiptNumber: null, outstandingPaid: null, resumed: null },
    { id: id("t"), resellerId: "r1", walletId: "w-r1", amount: 100, paymentReference: "", note: "Wrong amount", status: "cancelled", requestedBy: "u-r1", createdAt: at(-18, 12), decidedAt: at(-18, 12, 20), decidedBy: "u-r1", decisionNote: null, receiptNumber: null, outstandingPaid: null, resumed: null },
  );

  // -------------------------------------------------- stock deliveries
  // Free stock today is settings.freeStock; going back, add the eSIMs sold since and take away deliveries.
  // Two deliveries, sized so stock dipped just below the warning before each one arrived.
  {
    const soldOn = new Map<string, number>();
    for (const e of s.esims) {
      const d = dateInZone(new Date(e.createdAt));
      soldOn.set(d, (soldOn.get(d) ?? 0) + 1);
    }
    const soldBetween = (from: string, to: string) => [...soldOn].reduce((a, [d, n]) => a + (d > from && d <= to ? n : 0), 0);
    const d1 = addDays(today, -36);
    const d2 = addDays(today, -64);
    // free at the end of a day = today's free + sold after that day − deliveries after it
    const freeEnd1 = settings.freeStock + soldBetween(d1, today);
    // the day before the delivery ends at 17 free (below the warning at 20)
    const size1 = Math.max(10, freeEnd1 + (soldOn.get(d1) ?? 0) - 17);
    const freeEnd2 = freeEnd1 - size1 + soldBetween(d2, d1);
    // the earlier delivery came before stock reached the warning (no alert)
    const size2 = Math.max(10, freeEnd2 + (soldOn.get(d2) ?? 0) - 22);
    s.stockDeliveries.push({ id: "sd-1", date: d2, count: size2, reference: "STOCK-2026-03", sponsor: "SP05" }, { id: "sd-2", date: d1, count: size1, reference: "STOCK-2026-04", sponsor: "SP06" });
  }

  // -------------------------------------------------------------- alerts
  {
    const usedPct = (p: DPackage) => ((s.usage[p.id]?.mb ?? []).reduce((a, x) => a + x, 0) * BYTES.MB) / p.limitBytes;
    const label = (e: DEsim) => esimDisplayName({ iccid: e.iccid, label: e.label, customerName: s.customers.find((c) => c.id === e.customerId)?.name });
    const alert = (a: Omit<DAlert, "id" | "updatedAt" | "updatedBy" | "ruleId" | "esimId" | "resellerId" | "href"> & Partial<DAlert>): DAlert => ({
      id: id("al"),
      ruleId: null,
      esimId: null,
      resellerId: null,
      href: null,
      updatedAt: a.createdAt,
      updatedBy: null,
      ...a,
    });
    const ago = (min: number) => new Date(now.getTime() - min * 60000).toISOString();
    // usage at 80% and 100%, from the real usage of running plans
    const running = s.packages.filter((p) => p.state === "active" || p.state === "depleted");
    // one each for r1, r2, r3 and direct sales, so every viewer has one to see
    const near = running.filter((p) => p.state === "active" && usedPct(p) >= 0.8 && usedPct(p) < 1);
    const ownerOf = (p: DPackage) => s.esims.find((x) => x.id === p.esimId)?.resellerId ?? null;
    const at80 = (["r1", "r2", null, "r3"] as const).map((o) => near.find((p) => ownerOf(p) === o)).filter((p): p is DPackage => !!p);
    at80.forEach((p, i) => {
      const e = s.esims.find((x) => x.id === p.esimId)!;
      s.alerts.push(alert({ type: "usage_threshold", severity: "warning", title: `Data use at 80%: ${label(e)}`, detail: `${p.name} has used ${Math.floor(usedPct(p) * 100)}% of its data.`, resellerId: e.resellerId, esimId: e.id, href: `/esim/esims/${e.id}`, ruleId: "rule-80", status: i === 0 ? "open" : i === 1 ? "acknowledged" : "open", createdAt: ago(5 + i * 190) }));
    });
    const ruled = s.esims.find((e) => e.suspendedBy === "rule");
    if (ruled) {
      const p = [...pkgsOf(ruled.id)].sort((a, b) => usedPct(b) - usedPct(a))[0]!;
      s.alerts.push(alert({ type: "usage_threshold", severity: "danger", title: `Data use at 100%: ${label(ruled)} suspended`, detail: `${p.name} used ${Math.min(100, Math.floor(usedPct(p) * 100))}% of its data; the 100% rule suspended the eSIM.`, resellerId: ruled.resellerId, esimId: ruled.id, href: `/esim/esims/${ruled.id}`, ruleId: "rule-100", status: "open", createdAt: ago(60 * 26) }));
    }
    // credit alerts from the real credit: Low, Critical and Stopped (the level each wallet is at now)
    for (const w of s.wallets) {
      const level = creditStatus(s, w);
      if (level === "ok") continue;
      const name = w.resellerId ? s.resellers.find((x) => x.id === w.resellerId)!.companyName : "House wallet";
      const stop = s.creditEvents.filter((e) => e.walletId === w.id && e.kind === "stopped").at(-1);
      s.alerts.push(
        alert({
          type: `credit_${level}`,
          severity: level === "low" ? "warning" : "danger",
          title: level === "stopped" ? `Stopped: no credit: ${name}` : `Credit ${level}: ${name}`,
          detail:
            level === "stopped"
              ? `Credit reached €${settings.creditStopThreshold.toFixed(2)}. All eSIMs stopped and new sales are blocked until a top-up.`
              : `Credit is €${w.balance.toFixed(2)}: ${levelReason(s, w, level)}.`,
          resellerId: w.resellerId,
          walletId: w.id,
          href: w.kind === "house" ? `/esim/wallets/${w.id}` : "/esim/resellers?tab=credit",
          status: "open",
          createdAt: stop?.at ?? ago(60 * 9 + s.alerts.length * 37),
        }),
      );
    }
    const r5 = s.wallets.find((w) => w.id === "w-r5")!;
    if (r5.outstanding > 0)
      s.alerts.push(alert({ type: "outstanding_balance", severity: "danger", title: "Outstanding amount: Atlas Mobile Partners", detail: `€${r5.outstanding.toFixed(2)} of usage was reported after the credit ran out. It's taken first from the next top-up.`, resellerId: "r5", walletId: "w-r5", href: "/esim/wallets/w-r5", status: "open", createdAt: r5.stoppedAt ?? ago(60 * 30) }));
    s.alerts.push(
      alert({ type: "order_needs_check", severity: "warning", title: "An order is being verified", detail: "The supplier didn't confirm a 3GB Italy sale for Blue Horizon Tours. Don't sell again until it's checked.", resellerId: "r2", href: "/esim/orders/o-verify", status: "open", createdAt: ago(50) }),
      alert({ type: "usage_rating_late", severity: "warning", title: "Usage report is late: Blue Horizon Tours", detail: `Usage for ${formatDate(`${addDays(today, -3)}T12:00:00Z`)} is still estimated; the supplier's nightly report hasn't arrived.`, resellerId: "r2", href: "/esim/transactions", status: "acknowledged", createdAt: ago(60 * 20), updatedAt: ago(60 * 18), updatedBy: "u-support" }),
      alert({ type: "unpriced_network_usage", severity: "warning", title: "Usage on a network with no price", detail: "A phone used a network that has no Yesim price. That usage is held, not charged, until the price list has a price for it.", href: "/esim/coverage", status: "resolved", createdAt: at(-12, 4, 10), updatedAt: at(-11, 9, 30), updatedBy: "u-admin" }),
      alert({ type: "plan_held_by_daily_limit", severity: "danger", title: "Daily sale limit reached", detail: `All ${settings.dailySaleLimit} sales allowed by the supplier for the day were used; further sales were refused until midnight.`, status: "resolved", createdAt: at(-9, 17, 42), updatedAt: at(-8, 0, 1) }),
      alert({ type: "low_stock", severity: "warning", title: "Low stock", detail: `17 free eSIMs left, below the warning at ${settings.lowStockThreshold}. Resolved by delivery STOCK-2026-04.`, href: "/esim/inventory", status: "resolved", createdAt: at(-37, 11, 5), updatedAt: at(-36, 10, 0) }),
      alert({ type: "price_list_changed", severity: "info", title: "Yesim price list changed (version 14)", detail: "8 networks changed price: 4 up, 4 down.", href: "/esim/price-list?tab=history", status: "acknowledged", createdAt: at(-32, 2, 12), updatedAt: at(-32, 9, 40), updatedBy: "u-admin" }),
    );
    s.alerts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // -------------------------------------------------- notifications, audit
  const notify = (userId: string, title: string, body: string, href: string | null, offsetMin: number, read = false): DNotification => ({
    id: id("n"),
    userId,
    title,
    body,
    href,
    createdAt: new Date(now.getTime() - offsetMin * 60000).toISOString(),
    read,
  });
  const v = s.esims.find((e) => e.resellerId === "r1" && pkgsOf(e.id).some((p) => p.state === "active"))!;
  s.notifications.push(
    notify("u-admin", "Top-up request from Atlas Mobile Partners", "€400.00 is waiting for approval. Their eSIMs are stopped: no credit.", "/esim/topup-requests", 120),
    notify("u-admin", "An order is being verified", "The supplier didn't confirm a 3GB Italy sale for Blue Horizon Tours.", "/esim/orders/o-verify", 50),
    notify("u-admin", "Usage report is late", "Blue Horizon Tours: usage for 3 days ago is still estimated.", "/esim/transactions", 60 * 20, true),
    notify("u-admin", "Stock running low", "23 free eSIMs left; the warning is at 20.", "/esim/inventory", 60 * 50, true),
    notify("u-support", "An order is being verified", "The supplier didn't confirm a 3GB Italy sale for Blue Horizon Tours.", "/esim/orders/o-verify", 50),
    notify("u-support", "eSIM suspended by a rule", "Data use reached 100% on an eSIM with auto-suspend.", "/esim/esims", 60 * 26, true),
    notify("u-r1", "Data use at 80%", `${esimDisplayName({ iccid: v.iccid, label: v.label, customerName: s.customers.find((c) => c.id === v.customerId)?.name })} has used 80% of its package.`, `/esim/esims/${v.id}`, 60 * 5),
    notify("u-r1", "Top-up approved", "Your top-up was added to your wallet.", "/esim/wallet", 60 * 24 * 12, true),
    notify("u-sahan", "Data use at 80%", `${esimDisplayName({ iccid: v.iccid, label: v.label, customerName: s.customers.find((c) => c.id === v.customerId)?.name })} has used 80% of its package.`, `/esim/esims/${v.id}`, 60 * 5),
  );
  const audit = (actorId: string | null, action: string, entityType: string, entityId: string, summary: string, resellerId: string | null, createdAt: string, changes: DAudit["changes"] = null): DAudit => ({
    id: id("a"),
    actorId,
    action,
    entityType,
    entityId,
    summary,
    resellerId,
    createdAt,
    ip: demoIp(actorId),
    changes,
  });
  const nameOf = (rid: string | null) => s.resellers.find((r) => r.id === rid)?.companyName ?? "Direct sales";
  const planNameOf = (pid: string | null) => s.plans.find((p) => p.id === pid)?.name ?? "all package templates";
  const nowIsoSeed = now.toISOString();
  const past = (iso: string) => (iso < nowIsoSeed ? iso : new Date(now.getTime() - 60000).toISOString());
  const entries: DAudit[] = [];
  // sign-ins: each user's last one, and daily ones for our own team
  for (const u of s.users) if (u.lastSignInAt) entries.push(audit(u.id, "auth.signed_in", "user", u.id, `${u.fullName} signed in${u.passkeys.length && u.id === "u-admin" ? " with a passkey" : ""}`, u.resellerId, past(u.lastSignInAt)));
  for (const uid of ["u-admin", "u-support"]) for (let d = 1; d <= 14; d++) entries.push(audit(uid, "auth.signed_in", "user", uid, `${s.users.find((u) => u.id === uid)!.fullName} signed in`, null, at(-d, 8, 30 + (d % 20))));
  const locked = s.users.find((u) => u.locked);
  if (locked) entries.push(audit(locked.id, "auth.locked", "user", locked.id, `${locked.fullName}: account locked after 10 failed sign-ins`, locked.resellerId, new Date(now.getTime() - 4 * 60000).toISOString()));
  // sales and added plans
  for (const o of s.orders) {
    const plan = planNameOf(o.planId);
    entries.push(audit(o.userId, o.type === "new_esim" ? "order.created" : "order.plan_added", "order", o.id, `${o.type === "new_esim" ? "Sold an eSIM" : "Assigned a package"}: ${plan} (${nameOf(o.resellerId)})`, o.resellerId, past(o.createdAt)));
  }
  // credit stops and resumes (system: the credit check)
  for (const ev of s.creditEvents) {
    const w = s.wallets.find((x) => x.id === ev.walletId)!;
    const n = ev.esimIds.length;
    entries.push(
      audit(null, ev.kind === "stopped" ? "wallet.credit_stopped" : "wallet.credit_resumed", "wallet", w.id, ev.kind === "stopped" ? `Credit ran out (€${ev.credit.toFixed(2)}): ${n} eSIM${n === 1 ? "" : "s"} stopped, renewals paused, new sales blocked` : `Credit restored (€${ev.credit.toFixed(2)}): ${n} eSIM${n === 1 ? "" : "s"} resumed`, w.resellerId, past(ev.at)),
    );
  }
  // top-up requests decided
  for (const t of s.topups)
    if (t.decidedAt && t.decidedBy && t.status !== "pending")
      entries.push(audit(t.decidedBy, `topup.${t.status}`, "topup_request", t.id, `Top-up of €${t.amount.toFixed(2)} ${t.status}${t.receiptNumber ? ` (${t.receiptNumber})` : ""}`, t.resellerId, past(t.decidedAt)));
  // markup and discount changes, price list versions
  for (const m of s.markupHistory)
    if (m.previousPercent !== null && m.resellerId !== "house")
      entries.push(audit(m.changedBy, "reseller.markup_changed", "reseller", m.resellerId, `Markup changed from ${m.previousPercent}% to ${m.markupPercent}%: ${m.reason}`, m.resellerId, m.changedAt, [{ field: "Markup", before: `${m.previousPercent}%`, after: `${m.markupPercent}%` }]));
  for (const d of s.discounts)
    entries.push(audit(d.createdBy ?? "u-admin", "discount.created", "discount", d.id, `Discount ${d.percent}% on ${planNameOf(d.planId)} for ${nameOf(d.resellerId)}`, d.resellerId, past(d.createdAt), [{ field: "Discount", before: "—", after: `${d.percent}%` }]));
  for (const v of s.priceVersions.slice(1))
    entries.push(audit(null, "price_list.synced", "price_list", `v${v.version}`, `Yesim price list version ${v.version}: ${v.changes.filter((c) => c.newCost > c.oldCost).length} up, ${v.changes.filter((c) => c.newCost < c.oldCost).length} down`, null, v.syncedAt));
  entries.push(
    audit("u-r1", "assistant.disabled", "user", "u-ruwan", "Assistant Ruwan Dissanayake disabled", "r1", at(-15, 11, 5), [{ field: "Status", before: "Active", after: "Disabled" }]),
    audit("u-r1", "esim.credentials_viewed", "esim", v.id, "PIN and PUK shown", "r1", at(-2, 14, 12)),
    audit("u-admin", "reseller.status_changed", "reseller", "r6", "Reseller suspended", "r6", at(-30, 16, 40), [{ field: "Status", before: "Active", after: "Suspended" }]),
    audit("u-admin", "user.created", "user", "u-finance", "Staff user Dilini Fernando created (Finance); invitation sent to dilini@company.example", null, s.users.find((u) => u.id === "u-finance")!.createdAt),
  );
  s.audit.push(...entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));

  // Dilini's invitation (sent when her account was made)
  const dilini = s.users.find((u) => u.id === "u-finance")!;
  s.invitations.push({ token: "inv-u-finance-welcome", userId: dilini.id, sentAt: dilini.createdAt, expiresAt: new Date(Date.parse(dilini.createdAt) + 72 * 3600000).toISOString() });

  // set-up dates for authenticator apps: a few days after each account was created
  for (const u of s.users) if (u.mfaEnrolled) u.mfaEnrolledAt = new Date(Date.parse(u.createdAt) + 3 * 86400000).toISOString();

  s.seq = seq;

  // ---- credit notifications of the last five weeks: what the job sent at each change of level (same rules)
  replayCreditHistory(s, at(-35, 0, 0), new Date(now.getTime() - 86400000).toISOString());
  s.notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return s;
}
