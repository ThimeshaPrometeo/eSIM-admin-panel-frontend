/**
 * Demo eSIMs and orders (spec 8.2–8.6), with the backend's rules:
 * - resellers and assistants see and act on their own eSIMs only (404 otherwise);
 * - they lift only their own suspensions (D57); package actions are admin/staff;
 *   end of life and deleting plans are admin only and final (D58);
 * - nothing is reserved: usage is taken from the buyer's prepaid credit as it is
 *   reported; while the credit is at or below the stop threshold new sales and
 *   packages are refused (NO_CREDIT) and running packages show "Stopped: no
 *   credit" (decided 2026-12-02, replaces D46/D47's holds and funding queue);
 *   the same idempotency key returns the original result (D13).
 */
import { periodDays } from "@/lib/platform/template-form";
import { ApiError, errorMessage } from "./errors";
import { NETWORK_BY_ID, zoneNetworks } from "@/lib/demo/catalogue";
import { assertCanSell } from "@/lib/demo/billing";
import { forEachPackageDay, packageNetworks } from "@/lib/demo/rating";
import { creditInfo, esimName, esimView, walletOfReseller } from "@/lib/demo/derive";
import type { DEsim, DOrder, DPackage, DState } from "@/lib/demo/model";
import { expectedCostFor, type Buyer } from "@/lib/demo/pricing";
import { createRng, luhn } from "@/lib/demo/rng";
import { read, write } from "@/lib/demo/run";
import { latency } from "@/lib/demo/store";
import { SMDP_ADDRESS } from "@/lib/demo/seed";
import { assertScope, audit, authorize, notify, nowIso, paginate, requireRole, resellerAudience, tenantAudience, type Caller } from "@/lib/demo/session";
import { isPriced } from "@/lib/platform/coverage";
import { addDays, dateInZone } from "@/lib/platform/dates";
import { formatMoney, money } from "@/lib/platform/money";
import { rules } from "@/lib/platform/permissions";
import { bulkSkipReason, esimMatches, formatSpeed, isValidSender, LABEL_MAX, smsInfo, SPEED_LIMITS, transferRefusal } from "@/lib/platform/esim-rules";
import type { EsimStatus, InstallStatus, PlanState } from "@/lib/platform/status";
import type { BulkResult, Esim, EsimActivity, EsimCredentials, EsimDetail, EsimSupport, Money, Order, Page, SellInput, SellResult, UsageByNetwork, UsagePoint } from "@/lib/platform/types";
import { BYTES } from "@/lib/platform/units";

export type EsimFilters = {
  q?: string;
  status?: EsimStatus | "SUSPENDED_ANY" | null;
  installStatus?: InstallStatus | null;
  /** "blocked" = blocked by admin or stopped: no credit. */
  planState?: PlanState | "blocked" | null;
  planId?: string | null;
  country?: string | null;
  resellerId?: string | null;
  customerId?: string | null;
  page?: number;
  pageSize?: number;
};

/** Demo-only switch on the confirm step: what the supplier answers. */
export type SimulatedOutcome = "normal" | "needs_check" | "failed";

export type OrderFilters = { status?: Order["status"] | null; type?: Order["type"] | null; resellerId?: string | null };

function findEsim(c: Caller, id: string) {
  const e = c.s.esims.find((x) => x.id === id);
  if (!e) throw new ApiError(404, "NOT_FOUND");
  assertScope(c, e.resellerId);
  return e;
}

function findPackage(c: Caller, esimId: string, packageId: string) {
  const e = findEsim(c, esimId);
  const p = c.s.packages.find((x) => x.id === packageId && x.esimId === e.id);
  if (!p) throw new ApiError(404, "NOT_FOUND");
  return { e, p };
}

function lpa(e: DEsim) {
  return `LPA:1$${e.smdpAddress}$${e.activationCode}`;
}

function newIccid(s: DState) {
  const body = `893720401${String(100000000 + ((s.seq * 7919) % 899999999)).slice(-9)}`;
  return body + luhn(body);
}

function newCode(s: DState) {
  // a different code per eSIM, from the store's sequence (deterministic, no precision loss)
  const rng = createRng(s.seq * 7919 + 17);
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = () => Array.from({ length: 4 }, () => A[rng.int(0, A.length - 1)]).join("");
  return `${part()}-${part()}-${part()}-${part()}`;
}

function orderView(s: DState, o: DOrder): Order {
  const e = o.esimId ? s.esims.find((x) => x.id === o.esimId) : null;
  return {
    id: o.id,
    type: o.type,
    esimId: o.esimId,
    iccid: e?.iccid ?? null,
    planName: s.plans.find((p) => p.id === o.planId)?.name ?? "",
    resellerId: o.resellerId,
    resellerName: o.resellerId ? (s.resellers.find((r) => r.id === o.resellerId)?.companyName ?? null) : null,
    userName: s.users.find((u) => u.id === o.userId)?.fullName ?? "",
    status: o.status,
    expectedCost: money(o.expectedCost),
    failureReason: o.failureReason,
    createdAt: o.createdAt,
  };
}

/** The demo daily sale limit (Q-DAILYLIMIT). */
function countSale(s: DState) {
  const today = dateInZone(new Date());
  if (s.salesToday.date !== today) s.salesToday = { date: today, count: 0, capUsed: s.salesToday.capUsed };
  if (s.salesToday.count >= s.settings.dailySaleLimit) throw new ApiError(429, "DAILY_LIMIT_REACHED");
  if (s.salesToday.capUsed >= s.settings.saleCap) throw new ApiError(503, "SALE_CAP_REACHED");
}

const idempotent = new Map<string, SellResult>();

/** The shared sale logic for a new eSIM and for adding a plan (credit rule, D13). */
function placeOrder(c: Caller, input: SellInput, opts: { esimId: string | null; key: string; simulate: SimulatedOutcome }): SellResult {
  const replay = idempotent.get(opts.key);
  if (replay) return replay;
  const s = c.s;
  const plan = s.plans.find((p) => p.id === input.planId && p.status === "available");
  if (!plan) throw new ApiError(409, "PLAN_NOT_ACTIVE", "This package template isn't available to sell right now.");
  const resellerId = c.resellerId;
  if (resellerId && plan.allowedResellerIds && !plan.allowedResellerIds.includes(resellerId)) throw new ApiError(403, "PLAN_NOT_ALLOWED", "Your account can't assign this package template.");
  // a package must come from a template of the eSIM's sponsor; a new eSIM needs free stock of that sponsor
  if (opts.esimId) {
    const target = s.esims.find((e) => e.id === opts.esimId);
    if (target && target.sponsor !== plan.sponsor) throw new ApiError(409, "SPONSOR_MISMATCH", `This eSIM belongs to ${target.sponsor}; choose a ${target.sponsor} package template.`);
  } else if ((s.settings.freeStockBySponsor?.[plan.sponsor] ?? 1) <= 0) throw new ApiError(409, "OUT_OF_STOCK", `No free ${plan.sponsor} eSIMs left.`);
  if (resellerId && s.resellers.find((r) => r.id === resellerId)?.status !== "active") throw new ApiError(403, "RESELLER_SUSPENDED");
  const wallet = walletOfReseller(s, resellerId);
  assertCanSell(s, wallet);
  const buyer: Buyer = resellerId ? { kind: "reseller", resellerId } : { kind: "house" };
  const isNew = opts.esimId === null;
  if (isNew) countSale(s);

  const orderId = `o${++s.seq}`;
  const order: DOrder = {
    id: orderId,
    type: isNew ? "new_esim" : "add_plan",
    esimId: opts.esimId,
    packageId: null,
    planId: plan.id,
    resellerId,
    userId: c.u.id,
    status: "pending",
    expectedCost: expectedCostFor(s, plan, buyer),
    failureReason: null,
    idempotencyKey: opts.key,
    retailAmount: input.retailAmount ? Number(input.retailAmount) : null,
    createdAt: nowIso(),
  };
  s.orders.unshift(order);
  const rp = input.resellerPlanId ? s.resellerPlans.find((x) => x.id === input.resellerPlanId && x.resellerId === resellerId) : null;

  // the supplier answers (demo switch for the other outcomes)
  if (opts.simulate === "failed") {
    order.status = "failed";
    order.failureReason = "The supplier rejected the request. Nothing was charged.";
    const r: SellResult = { outcome: "failed", orderId, reason: order.failureReason };
    idempotent.set(opts.key, r);
    return r;
  }
  if (opts.simulate === "needs_check") {
    order.status = "needs_check";
    notify(s, tenantAudience(s), "An order is being verified", `The supplier didn't confirm a ${plan.name} sale.`, `/esim/orders/${orderId}`);
    const r: SellResult = { outcome: "needs_check", orderId };
    idempotent.set(opts.key, r);
    return r;
  }

  let esim: DEsim;
  if (isNew) {
    esim = {
      id: `e${++s.seq}`,
      iccid: newIccid(s),
      sponsor: plan.sponsor,
      status: "ACTIVE",
      suspendedBy: null,
      installStatus: "not_installed",
      installStatusRaw: null,
      resellerId,
      customerId: input.customerId ?? null,
      activationCode: newCode(s),
      smdpAddress: SMDP_ADDRESS,
      createdAt: nowIso(),
      lastActivityAt: null,
    };
    s.esims.unshift(esim);
    s.settings.freeStock = Math.max(0, s.settings.freeStock - 1);
    if (s.settings.freeStockBySponsor) s.settings.freeStockBySponsor[plan.sponsor] = Math.max(0, s.settings.freeStockBySponsor[plan.sponsor] - 1);
    s.salesToday.count += 1;
    s.salesToday.capUsed += 1;
  } else {
    esim = s.esims.find((e) => e.id === opts.esimId)!;
  }
  order.esimId = esim.id;

  const network = [...zoneNetworks(plan.zoneId)].filter(isPriced).sort((a, b) => a.costPerMb! - b.costPerMb!)[0]!;
  const startNow = input.activation.mode === "now";
  // a recurring template starts a series: a new package each period
  const renewal = plan.recurring
    ? {
        id: `rn${++s.seq}`,
        esimId: esim.id,
        planId: plan.id,
        resellerId,
        total: plan.recurring.renewals,
        created: 1,
        status: "running" as const,
        nextOn: startNow ? addDays(dateInZone(new Date()), periodDays(plan.recurring, plan.validityDays)) : null,
        stoppedAt: null,
        stoppedBy: null,
      }
    : null;
  if (renewal) s.renewals.push(renewal);
  const pkg: DPackage = {
    id: `pk${++s.seq}`,
    esimId: esim.id,
    orderId,
    planId: plan.id,
    resellerPlanId: rp?.id ?? null,
    name: rp?.name ?? plan.name,
    activation: input.activation.mode,
    activationDate: input.activation.mode === "date" ? (input.activation.start ?? null) : null,
    startedAt: startNow ? nowIso() : null,
    expiresAt: startNow ? new Date(`${addDays(dateInZone(new Date()), plan.validityDays)}T23:59:00+05:30`).toISOString() : null,
    limitBytes: plan.dataBytes,
    state: startNow ? "active" : "pending_activation",
    adminBlocked: false,
    networkId: network.id,
    altNetworkId: null,
    renewalId: renewal?.id ?? null,
    renewalIndex: renewal ? 1 : null,
    chargedFinal: 0,
    chargedEstimated: 0,
    createdAt: nowIso(),
  };
  s.packages.push(pkg);
  order.packageId = pkg.id;
  order.status = "completed";
  audit(c, isNew ? "order.esim_sold" : "order.plan_added", "order", orderId, `${pkg.name} ${isNew ? "sold" : "added"}`, resellerId);
  const r: SellResult = {
    outcome: "completed",
    orderId,
    esimId: esim.id,
    iccid: esim.iccid,
    activationCode: esim.activationCode,
    smdpAddress: esim.smdpAddress,
    lpa: lpa(esim),
    planName: pkg.name,
    limitBytes: pkg.limitBytes,
  };
  idempotent.set(opts.key, r);
  return r;
}

function setPackageEnded(_s: DState, p: DPackage) {
  p.state = "deleted";
}

function inScopeOf(c: Caller, resellerId: string | null) {
  return c.tenant || (resellerId !== null && resellerId === c.resellerId);
}

function changeCustomer(c: Caller, e: DEsim, customerId: string | null) {
  if (customerId) {
    const cust = c.s.customers.find((x) => x.id === customerId);
    if (!cust || cust.resellerId !== e.resellerId) throw new ApiError(404, "NOT_FOUND", "That customer belongs to someone else.");
  }
  if (e.customerId === customerId) return;
  const name = (cid: string | null) => (cid ? (c.s.customers.find((x) => x.id === cid)?.name ?? "") : "None");
  const before = name(e.customerId);
  e.customerId = customerId;
  audit(c, "esim.customer_changed", "esim", e.id, customerId ? `Customer set to ${name(customerId)}` : "Customer removed", e.resellerId, [{ field: "Customer", before, after: name(customerId) }]);
}

function supportCaller() {
  const c = authorize("esims", "manage");
  requireRole(c, "admin", "staff");
  return c;
}

function supportOf(e: DEsim) {
  e.support ??= { speedLimitKbps: null, speedChange: null, dataEnabled: true, dataChange: null, lastSms: null };
  return e.support;
}

function requireReason(reason: string) {
  if (reason.trim().length < 3) throw new ApiError(400, "REASON_REQUIRED", "Give a reason; it's kept in the audit log.");
}

function supportView(c: Caller, e: DEsim): EsimSupport {
  const sp = supportOf({ ...e });
  const who = (uid: string | null) => (uid ? (c.s.users.find((u) => u.id === uid)?.fullName ?? null) : null);
  return {
    speedLimitKbps: sp.speedLimitKbps,
    speedChange: sp.speedChange ? { ...sp.speedChange, by: who(sp.speedChange.by) } : null,
    dataEnabled: sp.dataEnabled,
    dataChange: sp.dataChange ? { ...sp.dataChange, by: who(sp.dataChange.by) } : null,
    lastSms: sp.lastSms ? { ...sp.lastSms, by: who(sp.lastSms.by) } : null,
  };
}

export const demoEsims = {
  listEsims: (f: EsimFilters = {}) =>
    read((): Page<Esim> => {
      const c = authorize("esims");
      const q = f.q?.trim().toLowerCase();
      const rows = c.s.esims
        .filter((e) => (c.tenant ? f.resellerId === undefined || f.resellerId === null || e.resellerId === (f.resellerId === "direct" ? null : f.resellerId) : e.resellerId === c.resellerId))
        .filter((e) => !f.customerId || e.customerId === f.customerId)
        .filter((e) => !q || esimMatches(q, { iccid: e.iccid, label: e.label, customerName: e.customerId ? c.s.customers.find((x) => x.id === e.customerId)?.name : null, imsi: e.imsi, msisdn: e.msisdn, activationCode: e.activationCode }))
        .map((e) => esimView(c.s, e))
        .filter((e) => !f.status || (f.status === "SUSPENDED_ANY" ? e.status === "SUSPENDED" : e.status === f.status))
        .filter((e) => !f.installStatus || e.installStatus === f.installStatus)
        .filter(
          (e) =>
            !f.planState ||
            e.plans.some((p) =>
              f.planState === "blocked" ? p.state === "blocked_by_admin" || p.state === "stopped_no_credit" : p.state === f.planState,
            ),
        )
        .filter((e) => !f.planId || e.plans.some((p) => p.planId === f.planId))
        // any country on the trip (all legs and networks)
        .filter((e) => !f.country || e.plans.some((p) => packageNetworks(c.s.packages.find((x) => x.id === p.id)!).some((id) => NETWORK_BY_ID.get(id)?.iso2 === f.country)))
        .sort((a, b) => (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt));
      return paginate(rows, f.page, f.pageSize ?? 1000);
    }),
  getEsim: (id: string) =>
    read((): EsimDetail => {
      const c = authorize("esims");
      const e = findEsim(c, id);
      const customer = e.customerId ? c.s.customers.find((x) => x.id === e.customerId) : null;
      const view = esimView(c.s, e);
      // admins and the owning reseller may stop or resume future renewals
      const canControl = c.u.role === "admin" || (c.u.role === "reseller" && c.resellerId === e.resellerId);
      for (const p of view.plans) if (p.renewal) p.renewal.canControl = canControl && p.renewal.status !== "finished";
      return {
        ...view,
        activationCode: e.activationCode,
        smdpAddress: e.smdpAddress,
        lpa: lpa(e),
        customerEmail: customer?.email ?? null,
        simName: e.simName ?? `${e.sponsor}_${e.iccid.slice(-8)}`,
        subscriberId: e.subscriberId ?? "",
        device: { eidLast4: e.eid ? e.eid.slice(-4) : null, imeiLast4: e.imei ? e.imei.slice(-4) : null },
        refreshedAt: e.refreshedAt ?? null,
        support: c.tenant ? supportView(c, e) : null,
      };
    }),
  /**
   * Stop or resume the future renewals of a recurring series (admin, or the
   * owning reseller). Packages already created keep running; resuming sets the
   * next renewal at the end of the newest package.
   */
  setRenewals: (renewalId: string, action: "stop" | "resume") =>
    write((): { status: "running" | "stopped" | "finished"; nextOn: string | null } => {
      const c = authorize("esims", "manage");
      const r = c.s.renewals.find((x) => x.id === renewalId);
      if (!r) throw new ApiError(404, "NOT_FOUND");
      const e = findEsim(c, r.esimId);
      if (!(c.u.role === "admin" || (c.u.role === "reseller" && c.resellerId === e.resellerId))) throw new ApiError(403, "FORBIDDEN");
      if (r.status === "finished") throw new ApiError(409, "RENEWALS_FINISHED", "All packages of this series have been created.");
      const plan = c.s.plans.find((p) => p.id === r.planId)!;
      if (action === "resume" && plan.renewalsPaused) throw new ApiError(409, "TEMPLATE_RENEWALS_PAUSED", `Renewals are paused for every package of ${plan.name}. An admin can run them again on the template.`);
      if (action === "stop") Object.assign(r, { status: "stopped", nextOn: null, stoppedAt: nowIso(), stoppedBy: c.u.id });
      else {
        const newest = c.s.packages.filter((p) => p.renewalId === r.id).sort((a, b) => (b.renewalIndex ?? 0) - (a.renewalIndex ?? 0))[0];
        const end = newest?.expiresAt ? dateInZone(new Date(newest.expiresAt)) : null;
        Object.assign(r, { status: "running", nextOn: end && plan.recurring ? addDays(end, 1) : null, stoppedAt: null, stoppedBy: null });
      }
      audit(c, action === "stop" ? "esim.renewals_stopped" : "esim.renewals_resumed", "esim", e.id, `${plan.name}: future renewals ${action === "stop" ? "stopped" : "resumed"}`, e.resellerId);
      return { status: r.status, nextOn: r.nextOn };
    }),
  /** Read live by the backend, never stored; every reveal is audit-logged (D28, D56). */
  getEsimCredentials: (id: string) =>
    write((): EsimCredentials => {
      const c = authorize("esims");
      const e = findEsim(c, id);
      audit(c, "esim.credentials_viewed", "esim", e.id, "PIN and PUK shown", e.resellerId);
      const d = e.iccid;
      return { pin1: d.slice(-4), puk1: d.slice(-12, -4), pin2: d.slice(-8, -4), puk2: `${d.slice(5, 9)}${d.slice(-4)}` };
    }),
  getEsimActivity: (id: string) =>
    read((): EsimActivity[] => {
      const c = authorize("esims");
      const e = findEsim(c, id);
      const name = (uid: string | null) => (uid ? (c.s.users.find((u) => u.id === uid)?.fullName ?? null) : null);
      const items: EsimActivity[] = [];
      for (const o of c.s.orders.filter((x) => x.esimId === e.id)) {
        const p = c.s.plans.find((x) => x.id === o.planId)?.name ?? "";
        const title = o.status === "cancelled" ? `${p} cancelled` : o.status === "failed" ? `${p} failed` : o.type === "new_esim" ? `eSIM sold with ${p}` : `${p} added`;
        items.push({ id: o.id, at: o.createdAt, kind: "order", title, detail: `Expected cost ${formatMoney(o.expectedCost)}`, actor: name(o.userId) });
      }
      // the owner's credit ran out (every eSIM of the wallet stopped) or a top-up resumed them
      for (const ev of c.s.creditEvents.filter((x) => x.esimIds.includes(e.id)))
        items.push({
          id: ev.id,
          at: ev.at,
          kind: "status",
          title: ev.kind === "stopped" ? "Stopped: no credit" : "Resumed: credit restored",
          detail: ev.kind === "stopped" ? `Data stopped and renewals paused (credit ${formatMoney(ev.credit)})` : `Data and renewals resumed after ${ev.reference} (credit ${formatMoney(ev.credit)})`,
          actor: null,
        });
      for (const p of c.s.packages.filter((x) => x.esimId === e.id)) {
        if (p.startedAt) items.push({ id: `${p.id}-s`, at: p.startedAt, kind: "plan", title: `${p.name} started`, detail: p.activation === "first_use" ? "On first use" : p.activation === "now" ? "Activated at sale" : "On the set date", actor: null });
        if ((p.state === "expired" || p.state === "depleted") && p.expiresAt) items.push({ id: `${p.id}-e`, at: p.expiresAt, kind: "plan", title: `${p.name} ${p.state === "depleted" ? "used up" : "expired"}`, detail: null, actor: null });
      }
      for (const a of c.s.audit.filter((x) => x.entityType === "esim" && x.entityId === e.id))
        items.push({ id: a.id, at: a.createdAt, kind: a.action === "esim.credentials_viewed" || a.action === "esim.device_id_viewed" ? "credentials_viewed" : "status", title: a.summary, detail: null, actor: name(a.actorId) });
      if (e.installStatus !== "not_installed" && e.lastActivityAt) items.push({ id: `${e.id}-i`, at: e.lastActivityAt, kind: "install", title: `Install status: ${e.installStatusRaw ?? e.installStatus.replace("_", " ")}`, detail: "Reported by the supplier", actor: null });
      return items.sort((a, b) => b.at.localeCompare(a.at));
    }),
  /** Usage for one eSIM: per day, and by country and network with the viewer's charges. */
  getEsimUsage: (id: string, period: { from: string; to: string }) =>
    read((): { daily: UsagePoint[]; byNetwork: UsageByNetwork[] } => {
      const c = authorize(["usage", "esims"]);
      const e = findEsim(c, id);
      const days = new Map<string, { bytes: number; estimated: boolean }>();
      const nets = new Map<string, UsageByNetwork & { amountN: number }>();
      // charged at the owner's prices (the house wallet pays Yesim cost), from the rated lines
      forEachPackageDay(
        c.s,
        (_p, day, lines) => {
          const d = days.get(day) ?? { bytes: 0, estimated: false };
          for (const l of lines) {
            const n = NETWORK_BY_ID.get(l.networkId)!;
            d.bytes += l.mb * BYTES.MB;
            d.estimated ||= l.estimated;
            const row = nets.get(n.id) ?? { iso2: n.iso2, country: n.country, operator: n.operator, bytes: 0, amount: "0", amountN: 0, estimated: false };
            row.bytes += l.mb * BYTES.MB;
            row.amountN += l.amount;
            row.estimated ||= l.estimated;
            nets.set(n.id, row);
          }
          days.set(day, d);
        },
        { packages: (p) => p.esimId === e.id, from: period.from, to: period.to },
      );
      const daily: UsagePoint[] = [];
      for (let d = period.from; d <= period.to; d = addDays(d, 1)) daily.push({ date: d, bytes: days.get(d)?.bytes ?? 0, estimated: days.get(d)?.estimated ?? false });
      return { daily, byNetwork: [...nets.values()].map(({ amountN, ...r }) => ({ ...r, amount: money(amountN) })).sort((a, b) => b.bytes - a.bytes) };
    }),

  // ------------------------------------------------------------- actions
  suspendEsim: (id: string, input: { reason?: string } = {}) =>
    write(() => {
      const c = authorize("esims", "manage");
      const e = findEsim(c, id);
      if (e.status === "END_OF_LIFE") throw new ApiError(409, "END_OF_LIFE_FINAL");
      e.status = "SUSPENDED";
      e.suspendedBy = c.tenant ? "admin" : "reseller";
      audit(c, "esim.suspended", "esim", e.id, `Suspended${input.reason ? `: ${input.reason}` : ""}`, e.resellerId);
    }),
  reactivateEsim: (id: string, input: { reason?: string } = {}) =>
    write(() => {
      const c = authorize("esims", "manage");
      const e = findEsim(c, id);
      if (e.status === "END_OF_LIFE") throw new ApiError(409, "END_OF_LIFE_FINAL");
      if (!rules.canReactivate(c.me, e.suspendedBy)) throw new ApiError(403, "REACTIVATE_NOT_ALLOWED");
      e.status = "ACTIVE";
      e.suspendedBy = null;
      audit(c, "esim.reactivated", "esim", e.id, `Reactivated${input.reason ? `: ${input.reason}` : ""}`, e.resellerId);
    }),
  /** Admin only. End of life needs the ICCID typed as confirmation and is final (D58). */
  setEndOfLife: (id: string, input: { reason: string; confirmation: string }) =>
    write(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin");
      const e = findEsim(c, id);
      if (e.status === "END_OF_LIFE") throw new ApiError(409, "END_OF_LIFE_FINAL");
      if (input.confirmation.trim() !== e.iccid) throw new ApiError(400, "CONFIRMATION_MISMATCH", "Type the eSIM's ICCID exactly to confirm.");
      e.status = "END_OF_LIFE";
      e.suspendedBy = null;
      for (const p of c.s.packages.filter((x) => x.esimId === e.id && (x.state === "active" || x.state === "pending_activation"))) setPackageEnded(c.s, p);
      audit(c, "esim.end_of_life", "esim", e.id, `Set to end of life: ${input.reason}`, e.resellerId);
    }),
  extendPackage: (esimId: string, packageId: string, input: { days: number; reason: string }) =>
    write(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin", "staff");
      const { e, p } = findPackage(c, esimId, packageId);
      const base = p.expiresAt ? new Date(p.expiresAt) : new Date();
      p.expiresAt = new Date(base.getTime() + input.days * 86400000).toISOString();
      if (p.state === "expired") p.state = "active";
      audit(c, "esim.plan_extended", "esim", e.id, `${p.name} extended by ${input.days} days: ${input.reason}`, e.resellerId);
    }),
  /** Add data: more data on the package (refused while the owner's credit is stopped); usage is charged per MB as usual. */
  addPackageData: (esimId: string, packageId: string, input: { addBytes: number; reason: string }) =>
    write(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin", "staff");
      const { e, p } = findPackage(c, esimId, packageId);
      assertCanSell(c.s, walletOfReseller(c.s, e.resellerId));
      p.limitBytes += input.addBytes;
      if (p.state === "depleted") p.state = "active";
      audit(c, "esim.plan_data_added", "esim", e.id, `${p.name}: data added (${Math.round(input.addBytes / BYTES.MB)} MB): ${input.reason}`, e.resellerId);
    }),
  setPackageBlocked: (esimId: string, packageId: string, input: { blocked: boolean; reason: string }) =>
    write(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin", "staff");
      const { e, p } = findPackage(c, esimId, packageId);
      p.adminBlocked = input.blocked;
      audit(c, input.blocked ? "esim.plan_blocked" : "esim.plan_unblocked", "esim", e.id, `${p.name} ${input.blocked ? "blocked" : "unblocked"}: ${input.reason}`, e.resellerId);
    }),
  deletePackage: (esimId: string, packageId: string, input: { reason: string }) =>
    write(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin");
      const { e, p } = findPackage(c, esimId, packageId);
      setPackageEnded(c.s, p);
      audit(c, "esim.plan_deleted", "esim", e.id, `${p.name} deleted: ${input.reason}`, e.resellerId);
    }),
  /** Link the eSIM to a customer of its owner, or clear it; audit-logged and on the timeline. */
  setEsimCustomer: (id: string, customerId: string | null) =>
    write(() => {
      const c = authorize("esims", "manage");
      const e = findEsim(c, id);
      changeCustomer(c, e, customerId);
    }),
  /** Our own name for the eSIM ("Italy trip"); empty clears it. */
  setEsimLabel: (id: string, label: string) =>
    write(() => {
      const c = authorize("esims", "manage");
      const e = findEsim(c, id);
      const next = label.trim().replace(/\s+/g, " ") || null;
      if (next && next.length > LABEL_MAX) throw new ApiError(400, "LABEL_TOO_LONG", `A label has at most ${LABEL_MAX} characters.`);
      const before = e.label ?? null;
      if (before === next) return;
      e.label = next;
      audit(c, "esim.label_changed", "esim", e.id, next ? `Label set to "${next}"` : "Label removed", e.resellerId, [{ field: "Label", before: before ?? "None", after: next ?? "None" }]);
    }),
  /** The full EID or IMEI, shown on request; every reveal is audit-logged. */
  revealDeviceId: (id: string, kind: "eid" | "imei") =>
    write((): string => {
      const c = authorize("esims");
      const e = findEsim(c, id);
      const value = kind === "eid" ? e.eid : e.imei;
      if (!value) throw new ApiError(404, "NOT_INSTALLED", "The phone hasn't reported it yet.");
      audit(c, "esim.device_id_viewed", "esim", e.id, `${kind === "eid" ? "EID" : "IMEI"} shown`, e.resellerId);
      return value;
    }),
  /**
   * Admin: move the eSIM to another reseller or to direct sales. Refused while
   * any package is running, not started, waiting for funds, blocked or still
   * renewing. The ICCID, history and usage stay; past usage stays reported
   * under the previous owner.
   */
  transferEsim: (id: string, input: { toResellerId: string | null; customerId: string | null; reason: string }) =>
    write(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin");
      const e = findEsim(c, id);
      if (input.reason.trim().length < 3) throw new ApiError(400, "REASON_REQUIRED", "Give a reason for the transfer.");
      const to = input.toResellerId;
      if (to && !c.s.resellers.some((r) => r.id === to)) throw new ApiError(404, "NOT_FOUND");
      const refusal = transferRefusal(esimView(c.s, e), to);
      if (refusal) throw new ApiError(409, "TRANSFER_REFUSED", refusal);
      if (input.customerId) {
        const cust = c.s.customers.find((x) => x.id === input.customerId);
        if (!cust || cust.resellerId !== to) throw new ApiError(404, "NOT_FOUND", "That customer belongs to someone else.");
      }
      const from = e.resellerId;
      const ownerName = (r: string | null) => (r ? (c.s.resellers.find((x) => x.id === r)?.companyName ?? r) : "Direct sales");
      const customerName = (cid: string | null) => (cid ? (c.s.customers.find((x) => x.id === cid)?.name ?? "") : "None");
      // past packages stay with the owner they were sold under
      for (const p of c.s.packages) if (p.esimId === e.id && p.ownerResellerId === undefined) p.ownerResellerId = from;
      const beforeCustomer = e.customerId;
      e.resellerId = to;
      e.customerId = input.customerId;
      audit(c, "esim.transferred", "esim", e.id, `Transferred from ${ownerName(from)} to ${ownerName(to)}: ${input.reason.trim()}`, to, [
        { field: "Owner", before: ownerName(from), after: ownerName(to) },
        { field: "Customer", before: customerName(beforeCustomer), after: customerName(input.customerId) },
      ]);
      if (to) notify(c.s, resellerAudience(c.s, to), "An eSIM was transferred to you", `${esimName(c.s, e)} is now yours.`, `/esim/esims/${e.id}`);
    }),
  /** Re-reads status, install status, packages and usage from the supplier (demo: a short simulated update). */
  refreshEsim: async (id: string) => {
    await latency();
    return write((): { refreshedAt: string; changes: string[] } => {
      const c = authorize("esims");
      const e = findEsim(c, id);
      const changes: string[] = [];
      if (e.installStatus === "downloaded") {
        e.installStatus = "installed";
        if (!e.imei) {
          const body = `35${String(100000000000 + ((c.s.seq * 7919) % 899999999999)).slice(-12)}`;
          e.imei = body + luhn(body);
        }
        changes.push("Install status is now Installed");
      }
      e.refreshedAt = nowIso();
      if (changes.length) audit(c, "esim.refreshed", "esim", e.id, `Refreshed from the supplier: ${changes.join("; ")}`, e.resellerId);
      return { refreshedAt: e.refreshedAt, changes };
    });
  },

  // -------------------------------------------------------- support tools
  setSpeedLimit: (id: string, input: { kbps: number | null; reason: string }) =>
    write(() => {
      const c = supportCaller();
      const e = findEsim(c, id);
      if (!SPEED_LIMITS.includes(input.kbps)) throw new ApiError(400, "SPEED_NOT_ALLOWED", "Choose one of the listed speeds.");
      requireReason(input.reason);
      const sp = supportOf(e);
      const before = sp.speedLimitKbps;
      sp.speedLimitKbps = input.kbps;
      sp.speedChange = { at: nowIso(), by: c.u.id, reason: input.reason.trim() };
      audit(c, "esim.speed_limit_set", "esim", e.id, `Speed limit set to ${formatSpeed(input.kbps)}: ${input.reason.trim()}`, e.resellerId, [{ field: "Speed limit", before: formatSpeed(before), after: formatSpeed(input.kbps) }]);
    }),
  setMobileData: (id: string, input: { enabled: boolean; reason: string }) =>
    write(() => {
      const c = supportCaller();
      const e = findEsim(c, id);
      requireReason(input.reason);
      const sp = supportOf(e);
      const before = sp.dataEnabled;
      sp.dataEnabled = input.enabled;
      sp.dataChange = { at: nowIso(), by: c.u.id, reason: input.reason.trim() };
      audit(c, input.enabled ? "esim.data_on" : "esim.data_off", "esim", e.id, `Mobile data turned ${input.enabled ? "on" : "off"}: ${input.reason.trim()}`, e.resellerId, [{ field: "Mobile data", before: before ? "On" : "Off", after: input.enabled ? "On" : "Off" }]);
    }),
  sendSms: (id: string, input: { sender: string; text: string }) =>
    write(() => {
      const c = supportCaller();
      const e = findEsim(c, id);
      if (e.status === "END_OF_LIFE") throw new ApiError(409, "END_OF_LIFE_FINAL");
      if (!isValidSender(input.sender)) throw new ApiError(400, "SENDER_INVALID", "A sender name has 1–11 letters, digits or spaces and at least one letter.");
      const info = smsInfo(input.text);
      if (!input.text.trim()) throw new ApiError(400, "TEXT_REQUIRED", "Write the message.");
      if (info.over) throw new ApiError(400, "SMS_TOO_LONG", `One message holds ${info.limit} characters.`);
      supportOf(e).lastSms = { at: nowIso(), by: c.u.id, sender: input.sender, text: input.text };
      audit(c, "esim.sms_sent", "esim", e.id, `SMS sent as ${input.sender}: "${input.text}"`, e.resellerId);
    }),

  // ---------------------------------------------------------- bulk actions
  /** Suspend or reactivate many eSIMs; each follows the single action's rules and is audit-logged on its own. */
  bulkSetStatus: (ids: string[], input: { action: "suspend" | "reactivate"; reason?: string }) =>
    write((): BulkResult => {
      const c = authorize("esims", "manage");
      const out: BulkResult = { done: [], skipped: [], failed: [] };
      for (const id of ids) {
        const e = c.s.esims.find((x) => x.id === id);
        if (!e || !inScopeOf(c, e.resellerId)) {
          out.failed.push({ id, name: id, reason: "Not found" });
          continue;
        }
        const name = esimName(c.s, e);
        const skip = bulkSkipReason(c.me, { ...e, customerName: null, label: e.label ?? null }, input.action);
        if (skip) {
          out.skipped.push({ id, name, reason: skip });
          continue;
        }
        const why = input.reason?.trim() ? `: ${input.reason.trim()}` : "";
        if (input.action === "suspend") {
          e.status = "SUSPENDED";
          e.suspendedBy = c.tenant ? "admin" : "reseller";
          audit(c, "esim.suspended", "esim", e.id, `Suspended (bulk)${why}`, e.resellerId);
        } else {
          e.status = "ACTIVE";
          e.suspendedBy = null;
          audit(c, "esim.reactivated", "esim", e.id, `Reactivated (bulk)${why}`, e.resellerId);
        }
        out.done.push({ id, name });
      }
      return out;
    }),
  /** What assigning one template to many eSIMs would do: the expected cost, the credit, whether it's blocked (no credit), and who is skipped. */
  bulkAssignPreview: (ids: string[], planId: string) =>
    read(() => {
      const c = authorize("sell_esim", "manage");
      const plan = c.s.plans.find((p) => p.id === planId && p.status === "available");
      if (!plan) throw new ApiError(409, "PLAN_NOT_ACTIVE", "This package template isn't available to sell right now.");
      const w = walletOfReseller(c.s, c.resellerId);
      const each = expectedCostFor(c.s, plan, c.resellerId ? { kind: "reseller", resellerId: c.resellerId } : { kind: "house" });
      const eligible: string[] = [];
      const skipped: { id: string; name: string; reason: string }[] = [];
      for (const id of ids) {
        const e = c.s.esims.find((x) => x.id === id);
        if (!e || !inScopeOf(c, e.resellerId)) continue;
        const reason = bulkSkipReason(c.me, { ...e, customerName: null, label: null }, "assign", { sponsor: plan.sponsor });
        if (reason) skipped.push({ id, name: esimName(c.s, e), reason });
        else eligible.push(id);
      }
      const credit = creditInfo(c.s, w);
      return {
        expectedEach: money(each) as Money,
        expectedTotal: money(each * eligible.length) as Money,
        credit: credit.credit,
        daysLeft: credit.daysLeft,
        stopped: credit.creditStatus === "stopped",
        eligible: eligible.length,
        skipped,
      };
    }),
  /** Assign the same template to many eSIMs: one order each, the same credit rule as Assign package. */
  bulkAssignPackage: (ids: string[], input: SellInput, idempotencyKey: string) =>
    write((): BulkResult => {
      const c = authorize("sell_esim", "manage");
      const plan = c.s.plans.find((p) => p.id === input.planId);
      const out: BulkResult = { done: [], skipped: [], failed: [] };
      for (const id of ids) {
        const e = c.s.esims.find((x) => x.id === id);
        if (!e || !inScopeOf(c, e.resellerId)) {
          out.failed.push({ id, name: id, reason: "Not found" });
          continue;
        }
        const name = esimName(c.s, e);
        const skip = bulkSkipReason(c.me, { ...e, customerName: null, label: null }, "assign", { sponsor: plan?.sponsor ?? null });
        if (skip) {
          out.skipped.push({ id, name, reason: skip });
          continue;
        }
        try {
          const r = placeOrder(c, { ...input, customerId: undefined }, { esimId: e.id, key: `${idempotencyKey}:${e.id}`, simulate: "normal" });
          if (r.outcome === "failed") out.failed.push({ id, name, reason: r.reason });
          else out.done.push({ id, name, note: r.outcome === "needs_check" ? "Being verified" : undefined });
        } catch (err) {
          out.failed.push({ id, name, reason: errorMessage(err) });
        }
      }
      return out;
    }),
  emailEsimQr: (id: string, email: string) =>
    write(() => {
      const c = authorize("esims");
      const e = findEsim(c, id);
      audit(c, "esim.qr_emailed", "esim", e.id, `QR code emailed to ${email}`, e.resellerId);
      return email;
    }),

  // -------------------------------------------------------------- selling
  createEsimOrder: (input: SellInput, idempotencyKey: string, simulate: SimulatedOutcome = "normal") =>
    write((): SellResult => {
      const c = authorize("sell_esim", "manage");
      return placeOrder(c, input, { esimId: null, key: idempotencyKey, simulate });
    }),
  addPlanToEsim: (esimId: string, input: SellInput, idempotencyKey: string, simulate: SimulatedOutcome = "normal") =>
    write((): SellResult => {
      const c = authorize("sell_esim", "manage");
      const e = findEsim(c, esimId);
      if (e.status === "END_OF_LIFE") throw new ApiError(409, "END_OF_LIFE_FINAL");
      // the Customer step: keep, change or clear the eSIM's customer (validated before the order)
      const newCustomer = input.customerId === undefined ? undefined : input.customerId;
      if (newCustomer && !c.s.customers.some((x) => x.id === newCustomer && x.resellerId === e.resellerId)) throw new ApiError(404, "NOT_FOUND", "That customer belongs to someone else.");
      const r = placeOrder(c, input, { esimId: e.id, key: idempotencyKey, simulate });
      if (newCustomer !== undefined && r.outcome !== "failed" && newCustomer !== e.customerId) changeCustomer(c, e, newCustomer);
      return r;
    }),
  /** The credit a sale uses, for the Sell flow's header: house wallet for admin/staff (a direct sale), else the reseller's. */
  getSellWallet: () =>
    read(() => {
      const c = authorize("sell_esim", "manage");
      const w = walletOfReseller(c.s, c.resellerId);
      const info = creditInfo(c.s, w);
      return {
        credit: info.credit,
        daysLeft: info.daysLeft,
        creditStatus: info.creditStatus,
        stopped: info.creditStatus === "stopped",
        outstanding: info.outstanding,
        stopThreshold: info.thresholds.stop,
        direct: !c.resellerId,
        walletName: c.resellerId ? "Your wallet" : "House wallet",
      };
    }),
  /** What selling would do now for this viewer: the expected cost, the credit, and whether it's refused (for the confirm step). */
  getSellContext: (planId: string) =>
    read(() => {
      const c = authorize("sell_esim", "manage");
      const plan = c.s.plans.find((p) => p.id === planId);
      if (!plan) throw new ApiError(404, "NOT_FOUND");
      const w = walletOfReseller(c.s, c.resellerId);
      const buyer: Buyer = c.resellerId ? { kind: "reseller", resellerId: c.resellerId } : { kind: "house" };
      const info = creditInfo(c.s, w);
      const today = dateInZone(new Date());
      const sold = c.s.salesToday.date === today ? c.s.salesToday.count : 0;
      return {
        expectedCost: money(expectedCostFor(c.s, plan, buyer)),
        credit: info.credit,
        daysLeft: info.daysLeft,
        stopped: info.creditStatus === "stopped",
        outstanding: info.outstanding,
        dailyLimitReached: sold >= c.s.settings.dailySaleLimit,
        direct: !c.resellerId,
        walletName: c.resellerId ? "Your wallet" : "House wallet",
      };
    }),

  // --------------------------------------------------------------- orders
  listOrders: (f: OrderFilters = {}) =>
    read((): Order[] => {
      const c = authorize(["sell_esim", "transactions"]);
      return c.s.orders
        .filter((o) => (c.tenant ? !f.resellerId || o.resellerId === (f.resellerId === "direct" ? null : f.resellerId) : o.resellerId === c.resellerId))
        .filter((o) => (!f.status || o.status === f.status) && (!f.type || o.type === f.type))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((o) => orderView(c.s, o));
    }),
  getOrder: (id: string) =>
    read((): Order => {
      const c = authorize(["sell_esim", "transactions"]);
      const o = c.s.orders.find((x) => x.id === id);
      if (!o) throw new ApiError(404, "NOT_FOUND");
      assertScope(c, o.resellerId);
      return orderView(c.s, o);
    }),
  /** Admin/staff: asks the supplier about a "being verified" order (demo: no match found yet). */
  checkOrder: (id: string) =>
    read(() => {
      const c = authorize("esims", "manage");
      requireRole(c, "admin", "staff");
      const o = c.s.orders.find((x) => x.id === id);
      if (!o || o.status !== "needs_check") throw new ApiError(409, "NOT_PENDING", "Only orders being verified can be checked.");
      return { matched: false, candidates: [] as string[] };
    }),
  /** Admin: completes a "being verified" order with the ICCID the supplier confirms, or fails it (nothing charged). */
  resolveOrder: (id: string, input: { outcome: "completed"; iccid: string } | { outcome: "failed"; note: string }) =>
    write(() => {
      const c = authorize("sell_esim");
      requireRole(c, "admin");
      const o = c.s.orders.find((x) => x.id === id);
      if (!o || o.status !== "needs_check") throw new ApiError(409, "NOT_PENDING", "Only orders being verified can be resolved.");
      const plan = c.s.plans.find((p) => p.id === o.planId)!;
      if (input.outcome === "failed") {
        o.status = "failed";
        o.failureReason = input.note || "The supplier confirmed no eSIM was created. Nothing was charged.";
        audit(c, "order.resolved_failed", "order", o.id, `Resolved as failed: ${o.failureReason}`, o.resellerId);
        return;
      }
      if (!/^\d{19,20}$/.test(input.iccid.trim())) throw new ApiError(400, "INVALID_ICCID", "An ICCID has 19 or 20 digits.");
      if (c.s.esims.some((e) => e.iccid === input.iccid.trim())) throw new ApiError(409, "ICCID_IN_USE", "That eSIM is already ours. Check the ICCID with the supplier.");
      const esim: DEsim = {
        id: `e${++c.s.seq}`,
        iccid: input.iccid.trim(),
        sponsor: plan.sponsor,
        status: "ACTIVE",
        suspendedBy: null,
        installStatus: "not_installed",
        installStatusRaw: null,
        resellerId: o.resellerId,
        customerId: null,
        activationCode: newCode(c.s),
        smdpAddress: SMDP_ADDRESS,
        createdAt: nowIso(),
        lastActivityAt: null,
      };
      c.s.esims.unshift(esim);
      const net = zoneNetworks(plan.zoneId).filter(isPriced)[0]!;
      const pkg: DPackage = {
        id: `pk${++c.s.seq}`,
        esimId: esim.id,
        orderId: o.id,
        planId: plan.id,
        resellerPlanId: null,
        name: plan.name,
        activation: "first_use",
        activationDate: null,
        startedAt: null,
        expiresAt: null,
        limitBytes: plan.dataBytes,
        state: "pending_activation",
        adminBlocked: false,
        networkId: net.id,
        altNetworkId: null,
        chargedFinal: 0,
        chargedEstimated: 0,
        createdAt: o.createdAt,
      };
      c.s.packages.push(pkg);
      o.status = "completed";
      o.esimId = esim.id;
      o.packageId = pkg.id;
      audit(c, "order.resolved_completed", "order", o.id, `Resolved as completed with ICCID ${esim.iccid}`, o.resellerId);
      if (o.resellerId) notify(c.s, resellerAudience(c.s, o.resellerId), "Order confirmed", `${plan.name} is ready on ${esimName(c.s, esim)}.`, `/esim/esims/${esim.id}`);
    }),
};

export type EsimsApi = typeof demoEsims;
