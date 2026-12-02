/**
 * Domain types the UI works with. Names follow the backend schema; `lib/api/*`
 * maps responses into these shapes, so components never see raw backend JSON.
 *
 * Money is a decimal string in EUR (as the backend returns it). Data amounts
 * are bytes. Dates are ISO strings in UTC.
 */
import type { SponsorId } from "./sponsors";
import type { Recurring, TemplateReach, TemplateStatus, Throttling } from "./template-form";
import type { PriceStats, ZoneNetworkRow } from "./zone-builder";
import type { Grants, Level } from "./permission-matrix";
import type { CreditStatus, EsimStatus, InstallStatus, OrderStatus, PlanState, SuspendedBy, TopupStatus } from "./status";
import type { TopEsimStatus } from "./top-esims";
import type { ChannelSet, CreditNotificationSettings, DeliveryStatus, LevelRules, LogLevel, NotifyLang, NotifyLevel, PersonalThreshold, RecipientKind, RecipientSet } from "./credit-notifications";

export type { Grants, Level };
export type Money = string;
export type Role = "admin" | "staff" | "reseller" | "assistant";

export const MODULES = [
  "dashboard",
  "sell_esim",
  "esims",
  "usage",
  "orders",
  "inventory",
  "alerts",
  "plans",
  "reseller_plans",
  "coverage",
  "price_lists",
  "discounts",
  "resellers",
  "customers",
  "assistants",
  "team",
  "wallets",
  "transactions",
  "topup_requests",
  "invoices",
  "profit_reports",
  "users",
  "staff_roles",
  "settings",
  "yesim_connection",
  "audit_log",
] as const;
export type Module = (typeof MODULES)[number];
export type Permissions = Record<Module, Level>;

/** The signed-in user (`GET /auth/me`). */
export type Me = {
  id: string;
  username: string;
  fullName: string;
  email: string;
  role: Role;
  resellerId: string | null;
  resellerName: string | null;
  staffRoleName: string | null;
  permissions: Permissions;
  mustChangePassword: boolean;
  mfaEnrolled: boolean;
  /** At least one passkey (counts as two-factor, D59). */
  hasPasskey: boolean;
  timeZone: string;
};

export type Page<T> = { data: T[]; page: number; pageSize: number; total: number };

/**
 * A wallet's prepaid credit (spec 2.1). Whatever is paid in becomes credit;
 * every eSIM of the wallet uses data from it. At or below the stop threshold
 * all of them stop until a top-up brings the credit back above it.
 */
export type CreditInfo = {
  credit: Money;
  /** Usage reported after the stop; taken first from the next top-up. */
  outstanding: Money;
  creditStatus: CreditStatus;
  /** Average daily usage charge over the last 7 days. */
  avgDailySpend: Money;
  /** "About N days left at current usage"; null when there was no usage in the last 7 days. */
  daysLeft: number | null;
  lastTopup: { amount: Money; at: string } | null;
  /** When the wallet's eSIMs were stopped (null = running). */
  stoppedAt: string | null;
  /** Low and Critical are shares of the last top-up; Stop is the setting. */
  thresholds: { low: Money; critical: Money; stop: Money };
};

export type WalletSummary = { walletId: string } & CreditInfo;

export type Reseller = {
  id: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  status: "active" | "suspended";
  /** Admin and staff only; never sent to resellers. */
  markupPercent: number | null;
  /** The reseller-wide discount, if any. */
  discountPercent: number | null;
  wallet: WalletSummary;
  esimCount: number;
  customerCount: number;
  assistantCount: number;
  createdAt: string;
};

export type Customer = {
  id: string;
  name: string;
  email: string;
  phone: string;
  resellerId: string | null;
  resellerName: string | null;
  esimCount: number;
  createdAt: string;
};

export type Zone = {
  id: string;
  name: string;
  /** The supplier's zone id ("LZ ID"). */
  supplierZoneId: string;
  /** The eSIM sponsor the zone belongs to (templates on it take this sponsor). */
  sponsor: SponsorId;
  networkProfile: string;
  /** "supplier" = a real supplier zone; "demo" = invented for the demo (demo data only); "built" = built here. */
  source: "supplier" | "demo" | "built";
  demoZone: boolean;
  networkCount: number;
  countryCount: number;
  /**
   * Networks in the zone with no supplier price. Plans may still use the zone
   * (Q-UNPRICED-ZONES): usage there goes to the admin review list, never charged at €0.
   */
  unpricedNetworks: number;
};

/** A network with the viewer's prices. `costPerMb` (supplier cost) is admin/staff only. */
export type PricedNetwork = {
  id: string;
  iso2: string;
  country: string;
  operator: string;
  tadigs: string[];
  mccMnc: string;
  lte: boolean;
  nr: boolean;
  volte: boolean;
  /** Viewer's price per MB; null = unavailable (no supplier price). */
  pricePerMb: number | null;
  costPerMb?: number | null;
  /** Whose prices these are (network prices belong to a sponsor). */
  sponsor?: SponsorId;
};

export type PriceRange = { min: number; typical: number; max: number };

/**
 * A package template: the supplier's "Prepaid package template" (called
 * "plan" in the API, like the backend). Admin/staff only.
 */
export type Plan = {
  id: string;
  /** Template name. */
  name: string;
  /** eSIM sponsor. */
  sponsor: SponsorId;
  zoneId: string;
  /** Location zone. */
  zoneName: string;
  demoZone: boolean;
  /** Countries (ISO2), operators, TADIGs and MCC-MNCs the zone holds. */
  countries: string[];
  operators: string[];
  tadigs: string[];
  mccMncs: string[];
  dataBytes: number;
  /** Valid (days). */
  validityDays: number;
  hotspot: boolean;
  throttling: Throttling | null;
  recurring: Recurring | null;
  /** Supplier "Cost (€)": informational only. */
  costEur: Money | null;
  /** Supplier "Priority": when an eSIM has several packages, which is used first. */
  priority: number;
  /** Supplier destination list (read only), null = none. */
  destinationList: string | null;
  /** Our lifecycle: Draft, Available (resellers can assign it), Retired. */
  status: TemplateStatus;
  /** Resellers allowed to assign it; null = all. */
  allowedResellerIds: string[] | null;
  countryCount: number;
  networkCount: number;
  /** Supplier cost per MB across the zone (admin/staff). */
  costPerMb: PriceRange | null;
  spreadRatio: number | null;
  soldCount: number;
  /** Packages running or about to (active, not started, renewing). */
  activePackages: number;
  /** Packages ever assigned from it (a template with packages can't go back to Draft). */
  packagesEver: number;
  /** Who a change reaches (shown before saving). */
  reach: TemplateReach;
  /** "Renewals: paused" for every package of the template, with the reason; null = running. */
  renewalsPaused: { reason: string; at: string; by: string } | null;
  /** The template's id at the supplier (OCS). Null for resellers. */
  ocsId: string | null;
  createdAt: string;
  /** Search: why the row matched when not by name, e.g. "Vodafone Italy (ITAOM, 222-10)". */
  match?: string | null;
};

/** A plan as one viewer can sell it (`GET /plans/catalogue`), in their own prices. */
export type CatalogueItem = {
  planId: string;
  resellerPlanId: string | null;
  name: string;
  basePlanName: string;
  zoneName: string;
  sponsor: SponsorId;
  dataBytes: number;
  validityDays: number;
  hotspot: boolean;
  recurring: Recurring | null;
  countries: string[];
  perGb: PriceRange;
  /** Plan total at the cheapest, typical and dearest network. */
  total: { min: Money; typical: Money; max: Money };
  sellingPrice: Money | null;
  /**
   * One package's expected cost at the viewer's prices: data × the typical
   * (median) price per GB in `iso2` (the chosen destination) or across the
   * zone (null), with the per-GB range. Null when nothing there is priced.
   */
  expected: { iso2: string | null; perGb: PriceRange; cost: Money } | null;
};

export type PlanPricingPreview = {
  zoneId: string;
  sponsor: SponsorId;
  countryCount: number;
  /** Price per MB for direct sales (retail markup). */
  retail: PriceRange | null;
  /** Each reseller's price per MB (their markup and reseller-wide discount). */
  resellers: { resellerId: string; name: string; status: "active" | "suspended"; perMb: PriceRange | null }[];
  networks: (PricedNetwork & { costPerMb: number | null })[];
  unpriced: number;
  costPerMb: PriceRange | null;
  spreadRatio: number | null;
  spreadWarning: boolean;
  spreadThreshold: number;
};

export type ResellerPlan = {
  id: string;
  planId: string;
  planName: string;
  name: string;
  description: string;
  sellingPrice: Money;
  status: "active" | "inactive";
  resellerId: string;
  resellerName: string;
  dataBytes: number;
  validityDays: number;
  zoneName: string;
  createdAt: string;
};

export type Discount = {
  id: string;
  resellerId: string;
  resellerName: string;
  planId: string | null;
  planName: string | null;
  percent: number;
  status: "active" | "inactive";
  createdAt: string;
};

export type EsimPlan = {
  id: string;
  orderId: string;
  planId: string;
  name: string;
  /** The template's supplier priority (1 = used first; BB-42). */
  priority: number;
  /** A recurring series: "Month 2 of 6", the next renewal, and whether the viewer may stop or resume it. */
  renewal: {
    id: string;
    index: number;
    total: number | null;
    period: Recurring["period"];
    /** "paused" = the owner's credit ran out; it proceeds by itself after a top-up. */
    status: "running" | "paused" | "stopped" | "finished";
    nextOn: string | null;
    canControl: boolean;
  } | null;
  state: PlanState;
  activation: "now" | "first_use" | "date";
  activationDate: string | null;
  startedAt: string | null;
  expiresAt: string | null;
  usedBytes: number;
  limitBytes: number;
  charges: { estimated: Money; final: Money };
  createdAt: string;
};

export type Esim = {
  id: string;
  iccid: string;
  sponsor: SponsorId;
  status: EsimStatus;
  suspendedBy: SuspendedBy | null;
  installStatus: InstallStatus;
  installStatusRaw: string | null;
  resellerId: string | null;
  resellerName: string | null;
  customerId: string | null;
  customerName: string | null;
  /** Our own name for the eSIM, e.g. "Italy trip" (optional). */
  label: string | null;
  plans: EsimPlan[];
  usedBytes: number;
  limitBytes: number;
  expiresAt: string | null;
  lastActivityAt: string | null;
  /** Where the phone was last on: country and network only, never coordinates. */
  lastSeen: EsimLastSeen | null;
  createdAt: string;
};

export type EsimLastSeen = { iso2: string; country: string; operator: string; at: string };

/** Who changed a support setting, when and why. */
export type SupportChange = { at: string; by: string | null; reason: string };

/** Support tools state (admin and staff only). `speedLimitKbps` null = unlimited. */
export type EsimSupport = {
  speedLimitKbps: number | null;
  speedChange: SupportChange | null;
  dataEnabled: boolean;
  dataChange: SupportChange | null;
  lastSms: { at: string; by: string | null; sender: string; text: string } | null;
};

export type EsimDetail = Esim & {
  activationCode: string;
  smdpAddress: string;
  lpa: string;
  customerEmail: string | null;
  /** The supplier's SIM name and subscriber ID (details section only). */
  simName: string;
  subscriberId: string;
  /** The phone's eSIM chip ID (from the install notification) and the last device IMEI, last 4 digits only; null = not known yet. */
  device: { eidLast4: string | null; imeiLast4: string | null };
  /** Last time this eSIM was re-read from the supplier. */
  refreshedAt: string | null;
  /** Admin and staff only; null for everyone else. */
  support: EsimSupport | null;
};

/** The outcome of a bulk action, per eSIM. */
export type BulkResult = {
  done: { id: string; name: string; note?: string }[];
  skipped: { id: string; name: string; reason: string }[];
  failed: { id: string; name: string; reason: string }[];
};

export type EsimCredentials = { pin1: string; puk1: string; pin2: string; puk2: string };

export type EsimActivity = {
  id: string;
  at: string;
  kind: "order" | "status" | "install" | "alert" | "credentials_viewed" | "plan";
  title: string;
  detail: string | null;
  actor: string | null;
};

export type UsagePoint = { date: string; bytes: number; estimated: boolean };
export type UsageByNetwork = { iso2: string; country: string; operator: string; bytes: number; amount: Money; estimated: boolean };

export type Order = {
  id: string;
  /** "add_plan" = Assign package; "renewal" = next package of a recurring series. */
  type: "new_esim" | "add_plan" | "renewal";
  esimId: string | null;
  iccid: string | null;
  planName: string;
  resellerId: string | null;
  resellerName: string | null;
  userName: string;
  status: OrderStatus;
  /** Expected cost of the package when it was sold: its data at the typical price (actual usage is charged per MB). */
  expectedCost: Money;
  failureReason: string | null;
  createdAt: string;
};

export type ActivationInput = { mode: "now" | "first_use" | "date"; start?: string };

export type SellInput = {
  planId: string;
  resellerPlanId?: string | null;
  customerId?: string | null;
  activation: ActivationInput;
  retailAmount?: Money | null;
};

/** What a sale or an add-plan returns (`POST /orders/esim`, `POST /esims/:id/plans`). */
export type SellResult =
  | {
      outcome: "completed";
      orderId: string;
      esimId: string;
      iccid: string;
      activationCode: string;
      smdpAddress: string;
      lpa: string;
      planName: string;
      limitBytes: number;
    }
  | { outcome: "needs_check"; orderId: string }
  | { outcome: "failed"; orderId: string; reason: string };

export type Wallet = {
  id: string;
  kind: "reseller" | "house";
  resellerId: string | null;
  name: string;
  status: "active" | "suspended";
} & CreditInfo;

/** One row of Reseller management › Credit alerts. */
export type CreditAlertRow = {
  resellerId: string;
  name: string;
  resellerStatus: "active" | "suspended";
  walletId: string;
  credit: Money;
  outstanding: Money;
  creditStatus: CreditStatus;
  daysLeft: number | null;
  avgDailySpend: Money;
  lastTopup: { amount: Money; at: string } | null;
  stoppedAt: string | null;
  /** eSIMs with a running package (stopped when the credit is). */
  liveEsims: number;
  pendingTopup: { id: string; amount: Money; createdAt: string } | null;
};

/**
 * `usage_charge`: one eSIM's usage on one day, taken from the credit.
 * `usage_outstanding`: usage reported after the stop, recorded as outstanding (credit unchanged).
 */
export type LedgerType = "topup" | "usage_charge" | "usage_reprice" | "usage_outstanding" | "adjustment" | "outstanding_recovery" | "deposit";

export type LedgerEntry = {
  id: string;
  walletId: string;
  walletName: string;
  resellerId: string | null;
  type: LedgerType;
  /** Signed: credits positive, debits negative. Outstanding usage shows its amount (credit unchanged). */
  amount: Money;
  /** Credit after the row. */
  balanceAfter: Money;
  /** Usage rows: the eSIM it was used on. */
  esimId: string | null;
  esimName: string | null;
  reference: string;
  description: string;
  /** Usage charges only: true until the nightly report makes them final. */
  estimated: boolean | null;
  createdAt: string;
};

export type TopupRequest = {
  id: string;
  resellerId: string;
  resellerName: string;
  walletId: string;
  amount: Money;
  paymentReference: string;
  note: string;
  status: TopupStatus;
  requestedBy: string;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  receiptNumber: string | null;
  /** Filled after approval: outstanding recovered, and whether the stopped eSIMs resumed. */
  effect: { outstandingPaid: Money; resumed: boolean } | null;
};

export type Assistant = {
  id: string;
  resellerId: string;
  resellerName: string;
  fullName: string;
  username: string;
  email: string;
  status: "active" | "disabled";
  /** Invited and hasn't set a password yet. */
  invited: boolean;
  grants: Grants;
  lastSignInAt: string | null;
  createdAt: string;
};

export type AppNotification = {
  id: string;
  title: string;
  body: string;
  href: string | null;
  createdAt: string;
  read: boolean;
};

export type DashboardFilters = { from: string; to: string; granularity: "day" | "month" | "year"; resellerId?: string | null };

export type DashboardData = {
  stats: {
    totalEsims: number;
    activeEsims: number;
    dataUsedBytes: number;
    credit: Money | null;
    revenue: Money | null;
    previous: { activeEsims: number; dataUsedBytes: number; revenue: Money | null };
  };
  /** Per bucket (day, month or year): final and estimated bytes. */
  usage: { bucket: string; finalBytes: number; estimatedBytes: number }[];
  monthly: { month: string; bytes: number }[];
  status: { key: "active" | "suspended" | "expired" | "pending" | "in_stock"; count: number }[];
  plansSold: { name: string; count: number }[];
  transactions: { bucket: string; credits: number; debits: number }[];
  topEsims: { id: string; iccid: string; bytes: number }[];
  byCountry: { iso2: string; country: string; bytes: number }[];
  revenue: { bucket: string; revenue: number; cost: number; profit: number }[] | null;
  recentCountries: string[];
};

// ------------------------------------------------------------ dashboard overview (spec 8.1, redesign 2026-11)

/** Dashboard filters. Country, network and plan narrow the usage lines; the reseller narrows everything. */
export type OverviewQuery = {
  from: string;
  to: string;
  granularity: "day" | "month" | "year";
  /** Deltas against the period of the same length just before. */
  compare: boolean;
  resellerId?: string | null;
  iso2?: string | null;
  networkId?: string | null;
  planId?: string | null;
};

/** A figure and the same figure in the previous period (null when not comparing). */
export type Trend = { value: number; previous: number | null };

/** Amber below the warning, red below the critical threshold (Settings). */
export type RunwayLevel = "ok" | "warning" | "critical";

export type AttentionItem = {
  key: "topups" | "credit_low" | "credit_stopped" | "orders_checking" | "low_stock" | "low_runway" | "unpriced_usage" | "late_reports" | "outstanding";
  label: string;
  count: number;
  /** The filtered page that lists them. */
  href: string;
  tone: "info" | "warning" | "danger";
  detail?: string;
};

export type OverviewBucket = { bucket: string; bytes: number; estimated: boolean };

/** A recent event for the dashboard's live feed and globe arcs. */
export type LiveEvent = { id: string; at: string; iso2: string; country: string; kind: "sale" | "in_use"; text: string };

/** What the filters can choose from: everything with usage in the viewer's scope (not narrowed by the other filters). */
export type OverviewOptions = { countries: { iso2: string; name: string }[]; networks: { id: string; label: string }[]; plans: { id: string; name: string }[] };

/** Admin and staff: the business in one screen (profit_reports needed for money). */
export type TenantOverview = {
  scope: "tenant";
  /** Can see revenue, cost and profit (profit_reports). Without it every money figure is 0 and hidden. */
  money: boolean;
  kpis: {
    revenue: Trend;
    cost: Trend;
    profit: Trend;
    marginPercent: Trend;
    bytes: Trend;
    /** eSIMs that used data in the period. */
    activeEsims: Trend;
    /** The part of revenue, cost and profit still estimated (provisional prices until the nightly report). */
    estimated: { revenue: number; cost: number; profit: number };
    supplier: { balance: number; avgDailyCost: number; runwayDays: number | null; level: RunwayLevel; warnDays: number; criticalDays: number };
    stock: { free: number; avgDailySales: number; daysLeft: number | null; level: RunwayLevel; warnDays: number; criticalDays: number };
  };
  /** Revenue = Yesim cost + profit, per bucket; `previousRevenue` when comparing. */
  series: (OverviewBucket & { revenue: number; cost: number; profit: number; previousRevenue: number | null })[];
  attention: AttentionItem[];
  countries: { iso2: string; name: string; revenue: number; cost: number; profit: number; bytes: number; marginPercent: number }[];
  networks: { id: string; operator: string; iso2: string; country: string; revenue: number; cost: number; profit: number; bytes: number }[];
  resellers: { id: string; name: string; revenue: number; profit: number; marginPercent: number; trend: number | null; credit: number | null; outstanding: number | null }[];
  plans: { id: string; name: string; sold: number; active: number; revenue: number; profit: number; avgBytesPerEsim: number }[];
  topEsims: TopEsims<TenantTopEsim>;
  options: OverviewOptions;
  /** The most recent sales and eSIM activity in scope, newest first. */
  live: LiveEvent[];
  /** The globe's signals run among these: top countries by data this month in scope, most used first. */
  signalCountries: string[];
  /** When this answer was computed (ISO), for "updated … ago". */
  generatedAt: string;
};

/** Resellers and assistants: their own scope, priced at their price. Never Yesim cost, markup or profit. */
export type ResellerOverview = {
  scope: "reseller";
  kpis: {
    spend: Trend;
    bytes: Trend;
    activeEsims: Trend;
    /** The part of spend still estimated. */
    estimatedSpend: number;
    customers: number;
    wallet: { credit: number; outstanding: number; avgDailySpend: number; runwayDays: number | null; level: RunwayLevel; creditStatus: CreditStatus; stoppedAt: string | null };
  };
  series: (OverviewBucket & { spend: number; previousSpend: number | null })[];
  attention: AttentionItem[];
  countries: { iso2: string; name: string; spend: number; bytes: number }[];
  networks: { id: string; operator: string; iso2: string; country: string; spend: number; bytes: number }[];
  plans: { id: string; name: string; sold: number; active: number; spend: number; avgBytesPerEsim: number }[];
  customers: { id: string; name: string; esims: number; spend: number; bytes: number }[];
  topEsims: TopEsims<ResellerTopEsim>;
  options: OverviewOptions;
  /** The most recent sales and eSIM activity in scope, newest first. */
  live: LiveEvent[];
  /** The globe's signals run among these: top countries by data this month in scope, most used first. */
  signalCountries: string[];
  /** When this answer was computed (ISO), for "updated … ago". */
  generatedAt: string;
};

export type Overview = TenantOverview | ResellerOverview;

/** One row of the dashboard's "Top eSIMs" (period and filters applied). */
export type TopEsimBase = {
  esimId: string;
  /** "Customer · label", the customer or label alone, else "eSIM ••• 1234". */
  name: string;
  /** Last 4 ICCID digits for the second line; null when the name already shows them. */
  iccidLast4: string | null;
  /** The template that carried most of its data in the period. */
  planId: string;
  templateName: string;
  lastSeen: EsimLastSeen | null;
  /** Data used in the period. */
  bytes: number;
  /** Part of its charges is still estimated (provisional prices until the nightly report). */
  estimated: boolean;
  status: TopEsimStatus;
  /** More than the Settings multiple × the median of eSIMs on the same template in the period. */
  unusual: { times: number; medianBytes: number; peers: number; templateName: string } | null;
};
/** Admin/staff: reseller, Yesim cost; revenue and profit with profit_reports (else null, and cost 0). */
export type TenantTopEsim = TopEsimBase & { resellerName: string; cost: number; revenue: number | null; profit: number | null };
/** Resellers and assistants: their own eSIMs and what their wallet paid. Never Yesim cost or profit. */
export type ResellerTopEsim = TopEsimBase & { spend: number };

export type TopEsims<R extends TopEsimBase> = {
  /** Top 10 by data used. */
  byData: R[];
  /** Top 10 by money (admin/staff: Yesim cost, empty without profit_reports; resellers: their spend). */
  byMoney: R[];
  /** The "Unusual" multiple in force (Settings). */
  unusualMultiple: number;
};

export type CoverageCountry = {
  iso2: string;
  name: string;
  networkCount: number;
  pricedCount: number;
  lte: boolean;
  nr: boolean;
  /** Active plans whose zone reaches this country. */
  planCount: number;
  /** false: priced but in no active plan's zone (admin/staff with scope "all" only). */
  inPlan: boolean;
  /** The viewer's cheapest price per MB in this country (null = nothing priced). */
  fromPerMb: number | null;
};

export type CoverageCountryDetail = {
  iso2: string;
  name: string;
  /** false: in no active plan's zone (admin/staff only). */
  inPlan: boolean;
  /** The networks the plans' zones hold here, `pricePerMb` null = "No price". */
  networks: PricedNetwork[];
  /** Active plans that work here. */
  plans: { id: string; name: string; dataBytes: number; validityDays: number; zoneName: string; sponsor: SponsorId; recurring: Recurring | null }[];
  /** Admin/staff: the zones containing this country, their size and how many plans use them. Empty for resellers and assistants. */
  zones: { id: string; name: string; demoZone: boolean; countryCount: number; planCount: number }[];
  /** "own": the viewer's prices; "cost": supplier cost (admin/staff); "reseller": the chosen reseller's prices (admin/staff). */
  priceBasis: "own" | "cost" | "reseller";
};

export type PriceListRow = PricedNetwork & {
  /** The network (`id` is unique per row: network and sponsor). */
  networkId: string;
  sponsor: SponsorId;
  zones: string[];
  /**
   * Admin/staff: the chain for the selected "Price for" (retail or one reseller);
   * `pricePerMb` is that price. Absent for resellers and assistants.
   */
  markupPercent?: number;
  discountPercent?: number;
  profitPerGb?: number | null;
  marginPercent?: number | null;
  /**
   * Changed in the latest price update: the price before, per MB, with today's markup
   * and discount (and the supplier cost before, for admin/staff). Null = unchanged.
   */
  change: { oldPricePerMb: number; oldCostPerMb?: number } | null;
};

/** Who the prices are for: direct sales at the retail markup, or one reseller. */
export type PriceFor = { kind: "retail" } | { kind: "reseller"; resellerId: string; name: string };

export type PriceList = {
  rows: PriceListRow[];
  /** The sponsor filter applied (null = all sponsors), and the sponsors whose prices are demo (derived). */
  sponsor: SponsorId | null;
  demoSponsors: SponsorId[];
  syncedAt: string;
  version: number;
  /** own = the viewer's own prices (reseller side); chain = admin/staff, with supplier cost, markup and discount. */
  basis: "own" | "chain";
  /** Admin/staff: whose prices the rows carry. Null for resellers and assistants (their own). */
  priceFor: PriceFor | null;
  /** Over the priced networks with a country, for the selected "Price for". Cost, markup and margin are null for resellers. */
  summary: { countriesPriced: number; networksPriced: number; avgCostPerGb: number | null; avgMarkupPercent: number | null; avgMarginPercent: number | null };
  /** The latest supplier price update that changed prices (the markers on the rows). */
  latestUpdate: { version: number; effectiveFrom: string; rises: number; falls: number } | null;
  /** How the supplier price list reaches us (Settings): the API sync, or a CSV from the supplier portal. */
  updateMethod: "sync" | "csv_import";
  /** The file the import uses when none is chosen (demo: the reference price list), else null. */
  importDefaultFile: string | null;
};

/** A network in a supplier price list file. */
export type ImportedNetwork = { iso2: string; country: string; operator: string; mccMnc: string; costPerMb: number | null };

/** What applying a supplier price list file would change (checked before applying). */
export type PriceListImportPreview = {
  /** Pass to applyPriceListImport. */
  token: string;
  fileName: string;
  /** Networks in the file (duplicates merged). */
  networks: number;
  added: ImportedNetwork[];
  removed: ImportedNetwork[];
  up: (ImportedNetwork & { networkId: string; oldCostPerMb: number; deltaPercent: number })[];
  down: (ImportedNetwork & { networkId: string; oldCostPerMb: number; deltaPercent: number })[];
  /** Price added to a network that had none, or taken away (network unavailable). */
  nowPriced: ImportedNetwork[];
  nowUnpriced: ImportedNetwork[];
  unchanged: number;
};

export type PriceListImportResult = { version: number | null; applied: number; skipped: number };

export type ZoneNetworkPrice = PricedNetwork & { costPerMb: number | null; examples: { resellerName: string; pricePerMb: number | null }[] };

/** One package from a template (template detail, Packages tab). */
export type TemplatePackage = {
  id: string;
  esimId: string;
  iccid: string;
  resellerName: string | null;
  state: "active" | "stopped" | "renewing" | "ended";
  /** "Month 2 of 6" for a recurring series. */
  renewalLabel: string | null;
  startedAt: string | null;
  expiresAt: string | null;
  usedBytes: number;
  limitBytes: number;
  createdAt: string;
};

export type PlanDetail = Plan & {
  /** "tenant": admin/staff (supplier cost, IDs, settings). "reseller": the viewer's own prices only. */
  viewer: "tenant" | "reseller";
  networks: ZoneNetworkPrice[];
  /** Recurring: series counts (live); `paused` = renewals paused because the owner's credit ran out. */
  series: { active: number; ended: number; paused: number; runningSeries: number; resellers: number } | null;
  /**
   * Admin/staff: one eSIM over the full commitment (until stopped: 12 packages),
   * all data used at the typical network, default markup. An estimate.
   */
  estimate: { packages: number; revenue: Money; cost: Money; profit: Money } | null;
  resellerPlans: number;
  unpriced: number;
  /** Price per MB for direct sales, and for each reseller (with whether they may assign it). */
  retail: PriceRange | null;
  resellerPrices: { resellerId: string; name: string; status: "active" | "suspended"; allowed: boolean; perMb: PriceRange | null }[];
  packages: {
    counts: Record<TemplatePackage["state"], number>;
    /** The newest packages per state (up to 100 each). */
    rows: TemplatePackage[];
    /** Admin/staff: revenue and profit from this template's packages (all time in the demo window). */
    revenue: Money | null;
    profit: Money | null;
  };
};

/** A location zone in the zones list (admin/staff). */
export type ZoneRow = Zone & {
  /** €/GB over the zone's priced networks (supplier cost, the zone's sponsor). */
  perGb: PriceStats | null;
  templates: { id: string; name: string; status: TemplateStatus }[];
  /** In use = at least one template is on it. */
  inUse: boolean;
  createdAt: string | null;
  /** Built here as a new version of this zone. */
  builtFrom: { id: string; name: string } | null;
};

/** One network on a zone page: supplier cost and the price for the chosen buyer. */
export type ZonePageNetwork = ZoneNetworkRow & { pricePerMb: number | null };

export type ZoneDetail = ZoneRow & {
  networks: ZonePageNetwork[];
  spreadWarning: boolean;
  spreadThreshold: number;
  defaultMarkupPercent: number;
  priceFor: PriceFor;
};

/** What the zone builder lists: every network with the sponsor's supplier price. */
export type ZoneBuilderData = { sponsor: SponsorId; networks: ZoneNetworkRow[]; defaultMarkupPercent: number; takenNames: string[] };

export type ZoneBuildInput = { name: string; sponsor: SponsorId; networkIds: string[]; fromZoneId: string | null };

/** "Move templates to this zone": each template's price range, before and after. */
export type ZoneMovePreview = {
  toZone: { id: string; name: string };
  templates: { id: string; name: string; status: TemplateStatus; fromZone: string; before: { perGb: PriceRange | null }; after: { perGb: PriceRange | null }; activePackages: number }[];
};

/** "Sync from OCS": what came back. */
export type TemplateSyncResult = { at: string; created: number; updated: number; unchanged: number };

/** Saving a template: done through the supplier API, or (setting) the values to enter in the OCS portal. */
export type TemplateSaveResult =
  | { kind: "saved"; plan: Plan }
  | { kind: "ocs_portal"; templateName: string; values: { label: string; value: string }[] };

export type AuditEntry = { id: string; actor: string; action: string; summary: string; createdAt: string };

export type DocumentRow = { id: string; number: string; kind: "statement" | "receipt" | "invoice"; title: string; amount: Money; issuedAt: string };

export type PermissionContext = { envelope: Grants; resellerName: string | null };

// ------------------------------------------------------------- finance (spec 8.32)

export type SimulationLine = {
  networkId: string;
  operator: string;
  iso2: string;
  country: string;
  mb: number;
  costPerMb: number;
  markupPercent: number;
  discountPercent: number;
  /** Yesim cost for the amount. */
  cost: number;
  /** After markup, before discount. */
  beforeDiscount: number;
  discountAmount: number;
  /** What the reseller pays (or the retail price for direct sales). */
  price: number;
  profit: number;
  marginPercent: number;
};

export type Simulation = { buyer: string; direct: boolean; bytes: number; lines: SimulationLine[] };

/** A usage charge explained (spec 8.32). Cost, markup, discount and profit are null for resellers. */
export type ChargeLine = {
  date: string;
  networkId: string;
  operator: string;
  iso2: string;
  country: string;
  planName: string;
  iccid: string;
  mb: number;
  costPerMb: number | null;
  cost: number | null;
  markupPercent: number | null;
  discountPercent: number | null;
  pricePerMb: number;
  charge: number;
  /** Our revenue from the line (tenant only). */
  revenue: number | null;
  profit: number | null;
  estimated: boolean;
  /** How an estimated line was priced until the nightly report: the eSIM's last known network, or the zone's median price. */
  provisional: "last_network" | "zone_median" | null;
  version: number;
};

export type ChargeBreakdown = {
  title: string;
  subtitle: string;
  lines: ChargeLine[];
  /** The charge as booked (cents; package-day charges are rounded once). */
  total: number;
  totalCost: number | null;
  /** Our revenue: the reseller charge, or the retail price for direct sales (tenant only). */
  totalRevenue: number | null;
  totalProfit: number | null;
  estimated: boolean;
  viewer: "tenant" | "reseller";
  /** A direct sale: the house wallet pays Yesim cost; revenue is the retail price. */
  direct: boolean;
};

export type ProfitRow = { key: string; label: string; mb: number; revenue: number; cost: number; profit: number; marginPercent: number };

export type ProfitReport = {
  totals: { revenue: number; cost: number; profit: number; marginPercent: number; mb: number; estimatedRevenue: number };
  series: { bucket: string; revenue: number; cost: number; profit: number }[];
  waterfall: { cost: number; markup: number; discount: number; revenue: number; profit: number };
  byReseller: ProfitRow[];
  byCountry: ProfitRow[];
  byNetwork: ProfitRow[];
  byPlan: ProfitRow[];
  reconciliation: {
    deposits: number;
    costToDate: number;
    implied: number;
    reported: number;
    difference: number;
    tolerance: number;
    reportedAt: string;
    depositsList: { date: string; amount: number; reference: string }[];
  };
};

export type PriceVersion = { version: number; effectiveFrom: string; syncedAt: string; changes: number; rises: number; falls: number; current: boolean };

export type PriceChange = {
  networkId: string;
  operator: string;
  iso2: string;
  country: string;
  oldCost: number;
  newCost: number;
  deltaPercent: number;
  impact: { resellerId: string; resellerName: string; oldPerGb: number; newPerGb: number }[];
};

export type MarkupChange = {
  id: string;
  resellerId: string;
  resellerName: string;
  /** ISO time from which usage is priced with it (the moment it was saved). */
  effectiveAt: string;
  markupPercent: number;
  previousPercent: number | null;
  changedAt: string;
  changedBy: string;
  reason: string;
};

export type InvoiceKind = "statement" | "receipt" | "invoice";

export type InvoiceSummary = {
  id: string;
  number: string;
  kind: InvoiceKind;
  title: string;
  resellerId: string | null;
  resellerName: string | null;
  period: string | null;
  amount: Money;
  issuedAt: string;
};

export type InvoiceDetail = InvoiceSummary & {
  usage: { date: string; planName: string; mb: number; amount: number; estimated: boolean }[];
  topups: { date: string; reference: string; amount: number }[];
  /** Statements: opening + top-ups − usage + outstanding + other = closing credit (EUR); `outstanding` = usage after a stop, not taken from the credit. */
  totals: { opening: number; usage: number; topups: number; other: number; closing: number; outstanding: number };
  taxWording: string;
  /** Watermark this document type's PDFs (Settings). */
  watermark: boolean;
  lines: { label: string; amount: number }[];
};

export type TenantSettings = {
  timeZone: string;
  currency: "EUR";
  defaultMarkupPercent: number;
  retailMarkupPercent: number;
  spreadWarningRatio: number;
  /** Credit at or below this stops every eSIM of the wallet and blocks sales (€, default 0). */
  creditStopThreshold: number;
  /** Credit alerts: Low / Critical at this % of the wallet's last top-up. */
  creditLowPercent: number;
  creditCriticalPercent: number;
  lowStockThreshold: number;
  /** Days of Yesim balance left at current spend: amber below the warning, red below the critical. */
  supplierRunwayWarnDays: number;
  supplierRunwayCriticalDays: number;
  /** Days of free eSIMs left at current sales: amber below the warning, red below the critical. */
  stockRunwayWarnDays: number;
  stockRunwayCriticalDays: number;
  /** Dashboard "Unusual" badge: an eSIM using more than this many times the median of eSIMs on the same template. */
  unusualUsageMultiple: number;
  watermark: Record<"statement" | "receipt" | "invoice" | "usage_report" | "price_list", boolean>;
  taxWording: string;
  /** How the supplier price list reaches us: the API sync, or a CSV exported from the supplier portal. */
  priceListUpdateMethod: "sync" | "csv_import";
  /** How package templates are created and edited: the supplier API, or by hand in the OCS portal (then "Sync from OCS"). */
  templateWriteMethod: "api" | "ocs_portal";
  mfaRequired: boolean;
};

// ---------------------------------------------------------------- operations (spec 8.7–8.9, 8.16, 8.27)

export type AlertType =
  | "usage_threshold"
  | "low_stock"
  | "credit_low"
  | "credit_critical"
  | "credit_stopped"
  | "order_needs_check"
  | "unpriced_network_usage"
  | "usage_rating_late"
  | "plan_held_by_daily_limit"
  | "outstanding_balance"
  | "price_list_changed";
export type AlertStatus = "open" | "acknowledged" | "resolved";

export type Alert = {
  id: string;
  type: AlertType;
  severity: "info" | "warning" | "danger";
  title: string;
  detail: string;
  resellerId: string | null;
  resellerName: string | null;
  esimId: string | null;
  href: string | null;
  /** The rule that raised it, e.g. "80% · notify". */
  rule: string | null;
  status: AlertStatus;
  createdAt: string;
  updatedAt: string;
  updatedByName: string | null;
};

export type AlertRule = {
  id: string;
  thresholdPercent: number;
  action: "notify" | "auto_suspend";
  enabled: boolean;
  createdAt: string;
  createdByName: string;
  updatedAt: string;
  /** Alerts this rule raised in the last 30 days. */
  raised30d: number;
};

export type UsageReportRow = {
  esimId: string;
  iccid: string;
  customerName: string | null;
  resellerName: string | null;
  plans: string[];
  /** Countries used, most data first (ISO2). */
  countries: string[];
  topNetwork: string | null;
  bytes: number;
  /** What the eSIM's owner was charged (resellers: their own cost). */
  charge: number;
  /** Admin/staff only. */
  yesimCost: number | null;
  estimated: boolean;
};

export type UsageReport = {
  totals: { bytes: number; charge: number; estimatedCharge: number; esims: number; yesimCost: number | null };
  series: { bucket: string; finalBytes: number; estimatedBytes: number }[];
  byCountry: { iso2: string; country: string; bytes: number }[];
  rows: UsageReportRow[];
  options: { plans: { id: string; name: string }[]; countries: { iso2: string; name: string }[]; networks: { id: string; name: string }[] };
  /** Watermark usage-report PDFs (Settings). */
  watermark: boolean;
};

export type Inventory = {
  free: number;
  /** Free eSIMs per sponsor. */
  bySponsor: { sponsor: SponsorId; free: number; assigned: number }[];
  assigned: number;
  threshold: number;
  series: { date: string; free: number; assigned: number }[];
  deliveries: { date: string; count: number; reference: string; sponsor: SponsorId }[];
  /** New eSIMs in the last 30 days. */
  sold30d: number;
};

export type SupplierJobId = "catalogue_sync" | "price_list_sync" | "usage_meter" | "nightly_reprice" | "credit_control" | "order_reconcile";

export type SupplierJob = {
  id: SupplierJobId;
  label: string;
  schedule: string;
  lastRunAt: string;
  nextRunAt: string | null;
  durationMs: number;
  result: "ok" | "warning" | "failed";
  message: string;
  /** "Sync now" allowed (catalogue and price list). */
  manual: boolean;
};

export type SupplierEvent = { id: string; at: string; type: string; esimId: string | null; iccid: string | null; detail: string; result: "processed" | "ignored" };

export type SupplierStatus = {
  status: "ok" | "degraded" | "down";
  checkedAt: string;
  account: { reseller: string; sponsor: string; networkProfile: string; writeMode: "read_only" | "enabled" };
  limits: { dailySaleLimit: number; salesToday: number; saleCap: number; capUsed: number };
  jobs: SupplierJob[];
  priceList: { version: number; effectiveFrom: string; syncedAt: string; rises: number; falls: number };
  /** Paths per the backend's design; `secretMasked` = the secret part is hidden (always in demo mode). */
  webhooks: { label: string; path: string; secretMasked: boolean }[];
  events: SupplierEvent[];
  balance: { reported: number; reportedAt: string; implied: number; difference: number; tolerance: number; houseWallet: number };
};

export type CustomerDetail = Customer & {
  esims: { id: string; iccid: string; label: string | null; status: import("./status").EsimStatus; suspendedBy: import("./status").SuspendedBy | null; planName: string | null; lastActivityAt: string | null }[];
};

// ---------------------------------------------------------------- accounts (spec 8.24, 8.25, 8.28, 8.30)

export type UserAccount = {
  id: string;
  username: string;
  fullName: string;
  email: string;
  role: Role;
  resellerId: string | null;
  resellerName: string | null;
  staffRoleId: string | null;
  staffRoleName: string | null;
  status: "active" | "disabled";
  locked: boolean;
  lockedUntil: string | null;
  /** Authenticator app set up. */
  mfaApp: boolean;
  passkeys: number;
  mustChangePassword: boolean;
  /** A pending invitation (hasn't set a password yet). */
  invite: { sentAt: string; expiresAt: string; expired: boolean } | null;
  lastSignInAt: string | null;
  createdAt: string;
};

/** "Invitation sent": where, until when; `demoLink` only in demo mode (no email is sent). */
export type Invitation = { sentTo: string; expiresAt: string; demoLink: string | null };

export type StaffRole = { id: string; name: string; grants: import("./permission-matrix").Grants; members: { id: string; fullName: string }[] };

export type AuditRecord = {
  id: string;
  at: string;
  actorId: string | null;
  actorName: string;
  actorUsername: string | null;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  resellerName: string | null;
  ip: string | null;
  changes: { field: string; before: string; after: string }[] | null;
};

export type MySecurity = {
  username: string;
  fullName: string;
  email: string;
  app: { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number };
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  lastSignInAt: string | null;
};

export type TotpSetup = { secret: string; otpauthUri: string };

// ---------------------------------------------------------------- credit notifications (spec 8.15a)

export type {
  ChannelSet,
  CreditNotificationSettings,
  DeliveryStatus,
  LevelRule,
  LevelRules,
  LogLevel,
  NotifyLang,
  NotifyLevel,
  PersonalThreshold,
  RecipientKind,
  RecipientSet,
} from "./credit-notifications";

/** An admin or staff member who can be chosen as a recipient. */
export type StaffRecipient = { id: string; name: string; email: string; role: "admin" | "staff" };

/** One of the reseller's people with their channel choices per level. */
export type NotificationPerson = {
  userId: string;
  name: string;
  email: string;
  role: "reseller" | "assistant";
  channels: Record<NotifyLevel, ChannelSet>;
};

/** A reseller's credit notifications: the rules and recipients in force, the admin's override, and the reseller's own extras. */
export type ResellerCreditNotifications = {
  resellerId: string;
  resellerName: string;
  /** The admin changed the rules or recipients for this reseller. */
  overridden: { rules: boolean; recipients: boolean; at: string | null; by: string | null };
  rules: LevelRules;
  recipients: Record<NotifyLevel, RecipientSet>;
  defaults: { rules: LevelRules; recipients: Record<NotifyLevel, RecipientSet> };
  /** The channels the admin allows per level (a person can only narrow them). */
  channels: Record<NotifyLevel, ChannelSet>;
  extraEmails: string[];
  personalThreshold: PersonalThreshold | null;
  language: NotifyLang;
  people: NotificationPerson[];
  stopThreshold: Money;
  /** The caller can change the reseller's own part (extra emails, personal threshold, channels). */
  canEditOwn: boolean;
};

export type MyCreditNotificationsInput = {
  extraEmails: string[];
  personalThreshold: PersonalThreshold | null;
  language: NotifyLang;
  /** Per user, per level. */
  userChannels: Record<string, Partial<Record<NotifyLevel, ChannelSet>>>;
};

/** One row of "Sent notifications": one notification on one channel. */
export type SentNotification = {
  id: string;
  at: string;
  walletId: string;
  resellerId: string | null;
  resellerName: string;
  level: LogLevel;
  reminder: boolean;
  channel: "email" | "in_app";
  language: NotifyLang;
  subject: string;
  body: string;
  credit: Money;
  status: DeliveryStatus;
  recipients: { name: string | null; address: string; kind: RecipientKind; status: DeliveryStatus; error: string | null }[];
};

export type SentNotificationFilters = {
  resellerId?: string | null;
  level?: LogLevel | null;
  channel?: "email" | "in_app" | null;
  status?: DeliveryStatus | null;
  q?: string;
};

export type TestEmail = { to: string; subject: string; body: string; language: NotifyLang };
export type CreditNotificationSettingsView = CreditNotificationSettings & { staff: StaffRecipient[]; stopThreshold: Money };
