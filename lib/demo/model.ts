/**
 * The demo store's tables. Internal to lib/demo: money is a number in EUR
 * here and becomes a decimal string at the API boundary, like the backend.
 * Names follow the backend schema.
 */
import type { Grants } from "@/lib/platform/permission-matrix";
import type { EsimStatus, InstallStatus, OrderStatus, SuspendedBy, TopupStatus } from "@/lib/platform/status";
import type { SponsorId } from "@/lib/platform/sponsors";
import type { Recurring, TemplateStatus, Throttling } from "@/lib/platform/template-form";
import type { CatalogueZone } from "./catalogue";
import type { AlertType, LedgerType, Role } from "@/lib/platform/types";
import type { ChannelSet, CreditNotificationSettings, DeliveryStatus, LevelRules, LogLevel, NotifyLang, NotifyLevel, PersonalThreshold, RecipientKind, RecipientSet } from "@/lib/platform/credit-notifications";

export const SCHEMA_VERSION = 25;

export type DUser = {
  id: string;
  username: string;
  fullName: string;
  email: string;
  role: Role;
  resellerId: string | null;
  staffRoleId: string | null;
  /** Assistants: their toggles (set by their reseller). */
  grants: Grants;
  status: "active" | "disabled";
  locked: boolean;
  /** Authenticator app (TOTP) set up. */
  mfaEnrolled: boolean;
  mfaEnrolledAt: string | null;
  /** Unused recovery codes (the codes themselves are shown once and not kept). */
  recoveryCodesLeft: number;
  passkeys: DPasskey[];
  mustChangePassword: boolean;
  /** Invited and hasn't set a password yet: can't sign in (decided 2026-11-23). */
  invitePending: boolean;
  /** Locked after 10 failed sign-ins, for 15 minutes or until an admin unlocks. */
  lockedUntil: string | null;
  lastSignInAt: string | null;
  createdAt: string;
};

export type DPasskey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

export type DStaffRole = { id: string; name: string; grants: Grants };

export type DReseller = {
  id: string;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  status: "active" | "suspended";
  markupPercent: number;
  createdAt: string;
};

export type DCustomer = { id: string; name: string; email: string; phone: string; resellerId: string | null; createdAt: string };

/**
 * A package template: the supplier's "Prepaid package template" (named
 * "plan" in the code and the API, as the backend does). Supplier fields:
 * name, sponsor, location zone, data, validity, hotspot, throttling,
 * recurring, priority, cost and the destination list. Ours: the lifecycle
 * (Draft / Available / Retired), which resellers may assign it, and whether
 * renewals run for the whole template.
 */
export type DPlan = {
  id: string;
  name: string;
  /** eSIM sponsor; always the zone's sponsor. */
  sponsor: SponsorId;
  zoneId: string;
  dataBytes: number;
  validityDays: number;
  /** Our lifecycle: Draft (not sellable), Available (resellers can assign it), Retired (no new sales; packages keep working). */
  status: TemplateStatus;
  /** Supplier "Priority": when an eSIM has several packages, which is used first (BB-42). */
  priority: number;
  /** Supplier destination list (read only here, preserved on edit); null = none. */
  destinationList: string | null;
  /** "Renewals: paused" for every package of this template (with the reason), or null = running. */
  renewalsPaused: { reason: string; at: string; by: string } | null;
  /** The supplier's "Cost (€)": informational, stored with the template; billing uses per-MB network prices. */
  costEur: number | null;
  hotspot: boolean;
  throttling: Throttling | null;
  recurring: Recurring | null;
  /** Resellers allowed to assign it; null = all. */
  allowedResellerIds: string[] | null;
  /** The template's id at the supplier (OCS), once it exists there. */
  ocsId: string | null;
  createdAt: string;
};

/**
 * A recurring series on one eSIM: a recurring template creates a new package
 * each period, up to `total` packages (null = until stopped). While the
 * owner's credit is stopped the series is paused (derived from the wallet)
 * and proceeds by itself after a top-up.
 */
export type DRenewal = {
  id: string;
  esimId: string;
  planId: string;
  resellerId: string | null;
  /** Packages in the series (null = renews until stopped). */
  total: number | null;
  /** Packages created so far (the newest is number `created`). */
  created: number;
  status: "running" | "stopped" | "finished";
  /** Date (YYYY-MM-DD) the next package is created, while running. */
  nextOn: string | null;
  stoppedAt: string | null;
  stoppedBy: string | null;
  /** Stopped by "Renewals: paused" on the template (resuming the template resumes it). */
  pausedByTemplate?: boolean;
};

export type DResellerPlan = {
  id: string;
  resellerId: string;
  planId: string;
  name: string;
  description: string;
  sellingPrice: number;
  status: "active" | "inactive";
  createdAt: string;
};

export type DDiscount = {
  id: string;
  resellerId: string;
  planId: string | null;
  percent: number;
  status: "active" | "inactive";
  createdAt: string;
  /** From this moment (ISO) usage is priced with it: the moment it was saved. */
  effectiveAt: string;
  /** The moment it stopped applying (removed or replaced), or null. */
  endedAt: string | null;
  createdBy: string | null;
};

/** One supplier price list version; `changes` are the networks whose €/MB changed in it. */
export type DPriceVersion = {
  version: number;
  effectiveFrom: string;
  syncedAt: string;
  changes: { networkId: string; oldCost: number; newCost: number }[];
};

/** A reseller's markup from the moment it was saved (first entry = the markup they started with). */
export type DMarkupChange = {
  id: string;
  resellerId: string;
  /** ISO time from which usage is priced with it (the save). */
  effectiveAt: string;
  markupPercent: number;
  previousPercent: number | null;
  changedAt: string;
  changedBy: string | null;
  reason: string;
};

/** Our prepaid account at the supplier: deposits we sent, and the balance the supplier reports. */
export type DSupplierAccount = {
  deposits: { id: string; date: string; amount: number; reference: string }[];
  /** Balance reported by the supplier at `reportedAt`. */
  reportedBalance: number;
  reportedAt: string;
  tolerance: number;
};

export type DEsim = {
  id: string;
  iccid: string;
  /** Every package on it comes from a template of this sponsor. */
  sponsor: SponsorId;
  status: EsimStatus;
  suspendedBy: SuspendedBy | null;
  installStatus: InstallStatus;
  installStatusRaw: string | null;
  resellerId: string | null;
  customerId: string | null;
  activationCode: string;
  smdpAddress: string;
  createdAt: string;
  lastActivityAt: string | null;
  /** Our own name for it ("Italy trip"); optional. */
  label?: string | null;
  /** Supplier identifiers: SIM name, subscriber ID, IMSI, phone number (MSISDN). */
  simName?: string;
  subscriberId?: string;
  imsi?: string;
  msisdn?: string | null;
  /** The phone's eSIM chip ID (install notification) and the last device IMEI; null until installed. */
  eid?: string | null;
  imei?: string | null;
  /** Last "Refresh from the supplier". */
  refreshedAt?: string | null;
  /** Support tools (admin/staff): speed limit (null = unlimited), mobile data, last SMS. */
  support?: DEsimSupport;
};

export type DSupportChange = { at: string; by: string; reason: string };
export type DEsimSupport = {
  speedLimitKbps: number | null;
  speedChange: DSupportChange | null;
  dataEnabled: boolean;
  dataChange: DSupportChange | null;
  lastSms: { at: string; by: string; sender: string; text: string } | null;
};

export type PackageState = "pending_activation" | "active" | "expired" | "depleted" | "deleted";

export type DPackage = {
  id: string;
  esimId: string;
  orderId: string;
  planId: string;
  resellerPlanId: string | null;
  name: string;
  activation: "now" | "first_use" | "date";
  activationDate: string | null;
  startedAt: string | null;
  expiresAt: string | null;
  limitBytes: number;
  state: PackageState;
  adminBlocked: boolean;
  /** Network the phone uses now (the last leg of its trip; drives the country shown). */
  networkId: string;
  /** A second network in the same country used on some days (roaming between operators), or null. */
  altNetworkId: string | null;
  /**
   * A trip across countries: from usage day `from` on, the phone is on these
   * networks. Without legs the package stays on `networkId` / `altNetworkId`.
   */
  legs?: { from: number; networkId: string; altNetworkId: string | null }[];
  /**
   * The owner its usage is reported under, frozen when the eSIM is
   * transferred (absent = the eSIM's current owner).
   */
  ownerResellerId?: string | null;
  /** A recurring series: its id and this package's number in it (1-based). */
  renewalId?: string | null;
  renewalIndex?: number | null;
  /** Charged so far, split by status (EUR, in the buyer's prices). */
  chargedFinal: number;
  chargedEstimated: number;
  createdAt: string;
};

export type DOrder = {
  id: string;
  /** "add_plan" = Assign package; "renewal" = the next package of a recurring series. */
  type: "new_esim" | "add_plan" | "renewal";
  esimId: string | null;
  packageId: string | null;
  planId: string;
  resellerId: string | null;
  userId: string;
  status: OrderStatus;
  /** The package's expected cost when sold (data × the typical price per MB). */
  expectedCost: number;
  failureReason: string | null;
  idempotencyKey: string | null;
  retailAmount: number | null;
  createdAt: string;
};

/**
 * A prepaid wallet: `balance` is the credit. Usage is taken from it; at or
 * below the stop threshold every eSIM of the wallet stops (`stoppedAt`) and
 * later usage becomes `outstanding`, paid first from the next top-up.
 */
export type DWallet = {
  id: string;
  kind: "reseller" | "house";
  resellerId: string | null;
  balance: number;
  outstanding: number;
  stoppedAt: string | null;
  /** The credit level last alerted (so each level is alerted once). */
  alertedLevel: "ok" | "low" | "critical" | "stopped";
  /** When each level was last sent (reminders count from it). */
  notifiedAt?: Partial<Record<NotifyLevel, string>>;
  /** The reseller's personal threshold was sent and the credit is still below it. */
  personalAlerted?: boolean;
};

/**
 * A reseller's credit notification settings: the admin's overrides (null =
 * the defaults) and what the reseller set for their own people.
 */
export type DResellerNotify = {
  rules: LevelRules | null;
  recipients: Record<NotifyLevel, RecipientSet> | null;
  extraEmails: string[];
  personalThreshold: PersonalThreshold | null;
  language: NotifyLang;
  /** Per user, per level: email and in-app (absent = both on). */
  userChannels: Record<string, Partial<Record<NotifyLevel, ChannelSet>>>;
  overriddenAt: string | null;
  overriddenBy: string | null;
};

/** One credit notification sent on one channel (the "Sent notifications" log). */
export type DSentNotification = {
  id: string;
  at: string;
  walletId: string;
  resellerId: string | null;
  level: LogLevel;
  reminder: boolean;
  channel: "email" | "in_app";
  language: NotifyLang;
  subject: string;
  body: string;
  /** Credit when it was sent. */
  credit: number;
  recipients: { userId: string | null; name: string | null; address: string; kind: RecipientKind; status: DeliveryStatus; error?: string | null; notificationId?: string | null }[];
};

/** A stop or resume of all of a wallet's eSIMs (eSIM activity, reseller history, audit). */
export type DCreditEvent = {
  id: string;
  walletId: string;
  kind: "stopped" | "resumed";
  at: string;
  /** eSIMs with a running package at that moment. */
  esimIds: string[];
  /** Credit after the event. */
  credit: number;
  /** What caused it: a usage charge, or a top-up / credit reference. */
  reference: string;
};

export type DLedger = {
  id: string;
  walletId: string;
  type: LedgerType;
  amount: number;
  balanceAfter: number;
  reference: string;
  description: string;
  estimated: boolean | null;
  /**
   * Usage rows posted live: the eSIM. Rows without it are a day's total for
   * the wallet, which the transactions list shows per eSIM (from the same
   * rated lines, so they add up to the cent).
   */
  esimId?: string | null;
  createdAt: string;
};

export type DTopup = {
  id: string;
  resellerId: string;
  walletId: string;
  amount: number;
  paymentReference: string;
  note: string;
  status: TopupStatus;
  requestedBy: string;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  receiptNumber: string | null;
  outstandingPaid: number | null;
  /** The approval brought a stopped wallet back above the threshold. */
  resumed: boolean | null;
};

export type DNotification = { id: string; userId: string; title: string; body: string; href: string | null; createdAt: string; read: boolean };

export type DAudit = {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  resellerId: string | null;
  createdAt: string;
  ip?: string | null;
  /** Before/after for changes (field labels in plain words). */
  changes?: { field: string; before: string; after: string }[] | null;
};

/** Daily usage per package: MB per day, index 0 = `start`. */
export type DUsage = { start: string; mb: number[] };

/** An alert (spec 8.9). Resellers and assistants see alerts with their reseller id only. */
export type DAlert = {
  id: string;
  type: AlertType;
  severity: "info" | "warning" | "danger";
  title: string;
  detail: string;
  resellerId: string | null;
  /** Credit alerts: the wallet (the house wallet has no reseller). */
  walletId?: string | null;
  esimId: string | null;
  href: string | null;
  ruleId: string | null;
  status: "open" | "acknowledged" | "resolved";
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
};

/** Usage threshold rule: at this % of a plan's data, notify or suspend the eSIM. */
export type DAlertRule = { id: string; thresholdPercent: number; action: "notify" | "auto_suspend"; enabled: boolean; createdAt: string; createdBy: string; updatedAt: string };

/** A delivery of free eSIMs into the supplier pool (one sponsor). */
export type DStockDelivery = { id: string; date: string; count: number; reference: string; sponsor: SponsorId };

export type DSettings = {
  defaultMarkupPercent: number;
  retailMarkupPercent: number;
  spreadWarningRatio: number;
  /** Credit at or below this (€) stops every eSIM of the wallet and blocks sales. */
  creditStopThreshold: number;
  watermark: Record<"statement" | "receipt" | "invoice" | "usage_report" | "price_list", boolean>;
  taxWording: string;
  priceListUpdateMethod: "sync" | "csv_import";
  lowStockThreshold: number;
  /** Dashboard runway colours: amber below the warning, red below the critical number of days. */
  supplierRunwayWarnDays: number;
  supplierRunwayCriticalDays: number;
  stockRunwayWarnDays: number;
  stockRunwayCriticalDays: number;
  /** Dashboard "Unusual" badge: more than this many times the template's median usage in the period. */
  unusualUsageMultiple: number;
  dailySaleLimit: number;
  saleCap: number;
  /** Free eSIMs in total (the sum of `freeStockBySponsor`). */
  freeStock: number;
  freeStockBySponsor: Record<SponsorId, number>;
  /** Last "Sync from OCS" of the package templates. */
  templatesSyncedAt: string;
  /**
   * How templates are created and edited: through the supplier API, or by
   * hand in the OCS portal (the wizard ends with the values to copy, then
   * "Sync from OCS"). Backlog BB-37.
   */
  templateWriteMethod: "api" | "ocs_portal";
};

export type DState = {
  schema: number;
  /** The demo's "today" (Asia/Colombo) when it was seeded. */
  seededOn: string;
  /** When the demo data was created: today's usage runs up to this moment. */
  seededAt: string;
  session: {
    userId: string | null;
    pendingMfaUserId: string | null;
    /** Wrong codes on the current 2FA challenge, and the lock they lead to. */
    mfaFailures?: number;
    mfaLockedUntil?: string | null;
  };
  seq: number;
  settings: DSettings;
  salesToday: { date: string; count: number; capUsed: number };
  staffRoles: DStaffRole[];
  users: DUser[];
  resellers: DReseller[];
  customers: DCustomer[];
  plans: DPlan[];
  /** Location zones built here ("Build a zone"), added to the supplier's zones. */
  builtZones: CatalogueZone[];
  resellerPlans: DResellerPlan[];
  discounts: DDiscount[];
  esims: DEsim[];
  packages: DPackage[];
  renewals: DRenewal[];
  orders: DOrder[];
  wallets: DWallet[];
  creditEvents: DCreditEvent[];
  ledger: DLedger[];
  topups: DTopup[];
  notifications: DNotification[];
  audit: DAudit[];
  usage: Record<string, DUsage>;
  /** Days whose usage report is late (still estimated), per reseller id ("house" for direct). */
  lateDays: Record<string, string[]>;
  priceVersions: DPriceVersion[];
  /** Supplier €/MB set by a price list import, over the reference catalogue (network id → price). */
  costOverrides: Record<string, number>;
  markupHistory: DMarkupChange[];
  supplier: DSupplierAccount;
  alerts: DAlert[];
  alertRules: DAlertRule[];
  /** Credit notification defaults (Reseller management › Credit alerts › Notification settings). */
  creditNotify: CreditNotificationSettings;
  /** Per reseller: overrides and the reseller's own extras. */
  resellerNotify: Record<string, DResellerNotify>;
  sentNotifications: DSentNotification[];
  stockDeliveries: DStockDelivery[];
  /** Manual "Sync now" runs of supplier jobs (job id → ISO time); scheduled runs are derived from the clock. */
  jobRuns: Record<string, string>;
  /** Templates waiting to be entered by hand in the OCS portal (guide mode); "Sync from OCS" brings them in. */
  pendingOcsTemplates?: { planId: string | null; name: string; input: import("@/lib/platform/template-form").TemplateInput }[];
  /** An authenticator set-up in progress (secret not yet confirmed). */
  mfaSetup: { userId: string; secret: string } | null;
  /** Password reset links sent (demo: shown on screen instead of emailed). */
  resetTokens: { token: string; userId: string; expiresAt: string }[];
  /** Invitation links (one live link per user; 72 hours). */
  invitations: { token: string; userId: string; sentAt: string; expiresAt: string }[];
};
