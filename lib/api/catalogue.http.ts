import { apiFetch } from "./client";
import type { CatalogueApi } from "./catalogue.demo";
import type { CatalogueItem, CoverageCountry, CoverageCountryDetail, Discount, Page, Plan, PlanDetail, PlanPricingPreview, PriceList, PriceListImportPreview, PriceListImportResult, ResellerPlan, TemplateSaveResult, TemplateSyncResult, Zone, ZoneBuilderData, ZoneDetail, ZoneMovePreview, ZoneRow } from "@/lib/platform/types";

const list = <T,>(path: string, query?: Record<string, string | number | boolean | null | undefined>) => apiFetch<Page<T> | T[]>(path, { query: { pageSize: 100, ...query } }).then((r) => (Array.isArray(r) ? r : r.data));

export const httpCatalogue: CatalogueApi = {
  listCoverageCountries: (f = {}) => list<CoverageCountry>("/coverage/countries", { q: f.q, zoneId: f.zoneId, planId: f.planId, tech: f.tech, resellerId: f.resellerId, scope: f.scope, sponsor: f.sponsor }),
  getCoverageCountry: (iso2, o = {}) => apiFetch<CoverageCountryDetail>(`/coverage/countries/${iso2}`, { query: { resellerId: o.resellerId, scope: o.scope, sponsor: o.sponsor } }),
  listZones: () => list<Zone>("/coverage/zones"),
  getCurrentPriceList: (o = {}) => apiFetch<PriceList>("/price-lists/current", { query: { format: "json", resellerId: o.resellerId, sponsor: o.sponsor } }),
  syncPriceList: () => apiFetch<{ status: "unchanged"; at: string }>("/price-lists/sync", { method: "POST" }),
  // supplier portal CSV import (backlog BB-31); the backend has no default file, so a file is required
  previewPriceListImport: (file) => apiFetch<PriceListImportPreview>("/price-lists/import/preview", { method: "POST", body: { fileName: file?.name ?? "", csv: file?.text ?? "" } }),
  applyPriceListImport: (token) => apiFetch<PriceListImportResult>(`/price-lists/import/${encodeURIComponent(token)}/apply`, { method: "POST" }),
  // package templates (BB-36): the supplier's prepaid package templates, "plans" in the API
  listPlans: (f = {}) => list<Plan>("/plans", { q: f.q, status: f.status, zoneId: f.zoneId, sponsor: f.sponsor }),
  getTemplateSettings: () => apiFetch<{ syncedAt: string; writeMethod: "api" | "ocs_portal"; pending: string[] }>("/plans/sync-status"),
  syncTemplates: () => apiFetch<TemplateSyncResult>("/plans/sync", { method: "POST" }),
  updatePlanSettings: (id, input) => apiFetch<Plan>(`/plans/${id}/settings`, { method: "PATCH", body: input }),
  setPlanStatus: (id, status) => apiFetch<Plan>(`/plans/${id}/status`, { method: "POST", body: { status } }),
  setTemplateRenewals: (id, running, reason) => apiFetch<Plan>(`/plans/${id}/renewals/${running ? "resume" : "pause"}`, { method: "POST", body: { reason } }),
  // location zones (BB-44); building a zone may be portal-only at the supplier (BB-40)
  listZoneRows: (f = {}) => list<ZoneRow>("/zones", { sponsor: f.sponsor, includeUnused: f.includeUnused, q: f.q }),
  getZone: (id, o = {}) => apiFetch<ZoneDetail>(`/zones/${id}`, { query: { resellerId: o.resellerId } }),
  getZoneBuilder: (sponsor) => apiFetch<ZoneBuilderData>("/zones/builder", { query: { sponsor } }),
  buildZone: (input) => apiFetch<ZoneRow>("/zones", { method: "POST", body: input }),
  previewMoveTemplates: (toZoneId, planIds) => apiFetch<ZoneMovePreview>(`/zones/${toZoneId}/move-templates/preview`, { method: "POST", body: { planIds } }),
  moveTemplates: (toZoneId, planIds) => apiFetch<{ moved: number }>(`/zones/${toZoneId}/move-templates`, { method: "POST", body: { planIds } }),
  getPlan: (id) => apiFetch<PlanDetail>(`/plans/${id}`),
  pricingPreview: (input) => apiFetch<PlanPricingPreview>("/plans/pricing-preview", { method: "POST", body: input }),
  createPlan: (input) => apiFetch<TemplateSaveResult>("/plans", { method: "POST", body: input }),
  updatePlan: (id, input) => apiFetch<TemplateSaveResult>(`/plans/${id}`, { method: "PATCH", body: input }),
  listPlansCatalogue: (f = {}) => list<CatalogueItem>("/plans/catalogue", { q: f.q, country: f.country }),
  listResellerPlans: () => list<ResellerPlan>("/reseller-plans"),
  createResellerPlan: (input) => apiFetch<{ id: string }>("/reseller-plans", { method: "POST", body: input }).then((r) => r.id),
  updateResellerPlan: (id, input) => apiFetch<void>(`/reseller-plans/${id}`, { method: "PATCH", body: input }),
  deleteResellerPlan: (id) => apiFetch<void>(`/reseller-plans/${id}`, { method: "DELETE" }),
  listDiscounts: () => list<Discount>("/discounts"),
  createDiscount: (input) => apiFetch<void>("/discounts", { method: "POST", body: input }),
  updateDiscount: (id, input) => apiFetch<void>(`/discounts/${id}`, { method: "PATCH", body: input }),
  deleteDiscount: (id) => apiFetch<void>(`/discounts/${id}`, { method: "DELETE" }),
  discountPreview: (input) =>
    apiFetch<{ network: string; beforePerGb: number; afterPerGb: number; currentPercent: number }>("/pricing/preview", { query: { resellerId: input.resellerId, planId: input.planId, percent: input.percent } }),
};
