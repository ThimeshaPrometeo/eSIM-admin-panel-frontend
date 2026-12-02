import { apiFetch } from "./client";
import type { CreditNotificationsApi } from "./credit-notifications.demo";
import type { CreditNotificationSettingsView, Page, ResellerCreditNotifications, SentNotification, TestEmail } from "@/lib/platform/types";

/** Credit notification endpoints (not in the backend yet: backlog BB-62 to BB-64). */
export const httpCreditNotifications: CreditNotificationsApi = {
  getCreditNotificationSettings: () => apiFetch<CreditNotificationSettingsView>("/credit-notifications/settings"),
  updateCreditNotificationSettings: (input) => apiFetch<CreditNotificationSettingsView>("/credit-notifications/settings", { method: "PUT", body: input }),
  getResellerCreditNotifications: (resellerId) => apiFetch<ResellerCreditNotifications>(`/resellers/${resellerId}/credit-notifications`),
  updateResellerCreditOverrides: (resellerId, input) => apiFetch<ResellerCreditNotifications>(`/resellers/${resellerId}/credit-notifications/overrides`, { method: "PUT", body: input }),
  resetResellerCreditOverrides: (resellerId) => apiFetch<ResellerCreditNotifications>(`/resellers/${resellerId}/credit-notifications/overrides`, { method: "DELETE" }),
  getMyCreditNotifications: () => apiFetch<ResellerCreditNotifications>("/me/credit-notifications"),
  updateMyCreditNotifications: (input) => apiFetch<ResellerCreditNotifications>("/me/credit-notifications", { method: "PUT", body: input }),
  listSentNotifications: (f = {}) =>
    apiFetch<Page<SentNotification>>("/credit-notifications/sent", { query: { resellerId: f.resellerId, level: f.level, channel: f.channel, status: f.status, q: f.q, pageSize: 100 } }).then((p) => p.data),
  sendTestCreditEmail: (input) => apiFetch<TestEmail>("/credit-notifications/test-email", { method: "POST", body: input }),
};
