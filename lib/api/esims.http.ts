import { apiFetch } from "./client";
import type { EsimsApi } from "./esims.demo";
import type { BulkResult, Esim, EsimActivity, EsimCredentials, EsimDetail, Money, Order, Page, SellResult, UsageByNetwork, UsagePoint, Wallet } from "@/lib/platform/types";

const idem = (key: string) => ({ "Idempotency-Key": key });

export const httpEsims: EsimsApi = {
  listEsims: (f = {}) => apiFetch<Page<Esim>>("/esims", { query: { ...f, status: f.status === "SUSPENDED_ANY" ? "SUSPENDED" : f.status } }),
  getEsim: (id) => apiFetch<EsimDetail>(`/esims/${id}`),
  setRenewals: (renewalId, action) => apiFetch<{ status: "running" | "stopped" | "finished"; nextOn: string | null }>(`/renewals/${renewalId}/${action}`, { method: "POST" }),
  getEsimCredentials: (id) => apiFetch<EsimCredentials>(`/esims/${id}/credentials`),
  getEsimActivity: (id) => apiFetch<Page<EsimActivity>>(`/esims/${id}/activity`, { query: { pageSize: 100 } }).then((p) => p.data),
  getEsimUsage: (id, period) =>
    Promise.all([
      apiFetch<UsagePoint[]>(`/esims/${id}/usage`, { query: { ...period, granularity: "day" } }),
      apiFetch<Page<{ lines: UsageByNetwork[] }>>("/usage/charges", { query: { esimId: id, ...period } }).then((p) => p.data.flatMap((d) => d.lines)),
    ]).then(([daily, byNetwork]) => ({ daily, byNetwork })),
  suspendEsim: (id, input = {}) => apiFetch<void>(`/esims/${id}/suspend`, { method: "POST", body: input }),
  reactivateEsim: (id, input = {}) => apiFetch<void>(`/esims/${id}/reactivate`, { method: "POST", body: input }),
  setEndOfLife: (id, input) => apiFetch<void>(`/esims/${id}/status`, { method: "PATCH", body: { status: "END_OF_LIFE", ...input } }),
  extendPackage: (esimId, packageId, input) => apiFetch<void>(`/esims/${esimId}/packages/${packageId}/extend`, { method: "POST", body: { newValidityDays: input.days, reason: input.reason } }),
  addPackageData: (esimId, packageId, input) => apiFetch<void>(`/esims/${esimId}/packages/${packageId}/limits`, { method: "POST", body: input }),
  setPackageBlocked: (esimId, packageId, input) => apiFetch<void>(`/esims/${esimId}/packages/${packageId}/${input.blocked ? "block" : "unblock"}`, { method: "POST", body: { reason: input.reason } }),
  deletePackage: (esimId, packageId, input) => apiFetch<void>(`/esims/${esimId}/packages/${packageId}`, { method: "DELETE", body: { confirm: true, ...input } }),
  setEsimCustomer: (id, customerId) => apiFetch<void>(`/esims/${id}/customer`, { method: "PATCH", body: { customerId } }),
  setEsimLabel: (id, label) => apiFetch<void>(`/esims/${id}`, { method: "PATCH", body: { label } }),
  revealDeviceId: (id, kind) => apiFetch<{ value: string }>(`/esims/${id}/device/${kind}`).then((r) => r.value),
  transferEsim: (id, input) => apiFetch<void>(`/esims/${id}/transfer`, { method: "POST", body: input }),
  refreshEsim: (id) => apiFetch<{ refreshedAt: string; changes: string[] }>(`/esims/${id}/refresh`, { method: "POST" }),
  setSpeedLimit: (id, input) => apiFetch<void>(`/esims/${id}/speed-limit`, { method: "PUT", body: input }),
  setMobileData: (id, input) => apiFetch<void>(`/esims/${id}/mobile-data`, { method: "PUT", body: input }),
  sendSms: (id, input) => apiFetch<void>(`/esims/${id}/sms`, { method: "POST", body: input }),
  bulkSetStatus: (ids, input) => apiFetch<BulkResult>("/esims/bulk/status", { method: "POST", body: { ids, ...input } }),
  bulkAssignPreview: (ids, planId) =>
    apiFetch<{ expectedEach: Money; expectedTotal: Money; credit: Money; daysLeft: number | null; stopped: boolean; eligible: number; skipped: { id: string; name: string; reason: string }[] }>("/esims/bulk/plans/preview", { method: "POST", body: { ids, planId } }),
  bulkAssignPackage: (ids, input, key) => apiFetch<BulkResult>("/esims/bulk/plans", { method: "POST", body: { ids, ...input }, headers: idem(key) }),
  emailEsimQr: (id, email) => apiFetch<void>(`/esims/${id}/qr/email`, { method: "POST", body: { email } }).then(() => email),
  createEsimOrder: (input, key) => apiFetch<SellResult>("/orders/esim", { method: "POST", body: input, headers: idem(key) }),
  addPlanToEsim: (esimId, input, key) => apiFetch<SellResult>(`/esims/${esimId}/plans`, { method: "POST", body: input, headers: idem(key) }),
  // the backend's wallet answer (GET /wallets/me: credit, status, days left; BB-CREDIT)
  getSellWallet: () =>
    apiFetch<Wallet>("/wallets/me").then((w) => ({
      credit: w.credit,
      daysLeft: w.daysLeft,
      creditStatus: w.creditStatus,
      stopped: w.creditStatus === "stopped",
      outstanding: w.outstanding,
      stopThreshold: w.thresholds.stop,
      direct: w.kind === "house",
      walletName: w.kind === "house" ? "House wallet" : "Your wallet",
    })),
  getSellContext: (planId) =>
    apiFetch<{ expectedCost: Money }>("/pricing/preview", { query: { planId } }).then(async (p) => {
      const w = await apiFetch<Wallet>("/wallets/me");
      return {
        expectedCost: p.expectedCost,
        credit: w.credit,
        daysLeft: w.daysLeft,
        stopped: w.creditStatus === "stopped",
        outstanding: w.outstanding,
        dailyLimitReached: false,
        direct: w.kind === "house",
        walletName: w.kind === "house" ? "House wallet" : "Your wallet",
      };
    }),
  listOrders: (f = {}) => apiFetch<Page<Order>>("/orders", { query: { ...f, pageSize: 100 } }).then((p) => p.data),
  getOrder: (id) => apiFetch<Order>(`/orders/${id}`),
  checkOrder: (id) => apiFetch<{ matched: boolean; candidates: string[] }>(`/orders/${id}/check`, { method: "POST" }),
  resolveOrder: (id, input) => apiFetch<void>(`/orders/${id}/resolve`, { method: "POST", body: input }),
};
