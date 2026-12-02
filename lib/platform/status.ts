/**
 * The one place that turns backend status values into UI labels and chip
 * tones (CONVENTIONS §7). Tones: positive (Emerald) = active/success/final,
 * warning = estimated/80%/low balance, danger = suspended/blocked/error,
 * neutral = expired/ended/inactive/in stock, info (Azure) = installed/pending.
 */
export type StatusTone = "positive" | "warning" | "danger" | "neutral" | "info";
export type StatusInfo = { label: string; tone: StatusTone };

export type EsimStatus = "ACTIVE" | "INACTIVE" | "DISCONNECTED" | "SUSPENDED" | "END_OF_LIFE" | "UNKNOWN";
export type SuspendedBy = "reseller" | "admin" | "rule";
export type InstallStatus =
  | "not_installed" | "downloaded" | "installed" | "enabled" | "disabled" | "deleted" | "error" | "unknown";
export type PlanState =
  | "stopped_no_credit" | "blocked_by_admin"
  | "pending_first_use" | "active" | "expired" | "ended";
export type OrderStatus = "pending" | "completed" | "failed" | "needs_check" | "cancelled";
/** A wallet's credit level (spec 2.1): Low / Critical against the last top-up, Stopped at the stop threshold. */
export type CreditStatus = "ok" | "low" | "critical" | "stopped";
export type ChargeStatus = "accruing" | "rated" | "posted";
export type TopupStatus = "pending" | "approved" | "rejected" | "cancelled";

export function esimStatus(status: EsimStatus, suspendedBy?: SuspendedBy | null): StatusInfo {
  switch (status) {
    case "ACTIVE": return { label: "Active", tone: "positive" };
    case "SUSPENDED":
      return {
        label: suspendedBy === "admin" ? "Suspended by admin" : suspendedBy === "rule" ? "Suspended by rule" : "Suspended by reseller",
        tone: "danger",
      };
    case "END_OF_LIFE": return { label: "End of life", tone: "neutral" };
    case "INACTIVE": return { label: "Inactive", tone: "neutral" };
    case "DISCONNECTED": return { label: "Disconnected", tone: "warning" };
    default: return { label: "Unknown", tone: "neutral" };
  }
}

/** Unknown install values show the supplier's raw string as is (spec 8.3). */
export function installStatus(status: InstallStatus, raw?: string | null): StatusInfo {
  const map: Record<InstallStatus, StatusInfo> = {
    not_installed: { label: "Not installed", tone: "neutral" },
    downloaded: { label: "Downloaded", tone: "info" },
    installed: { label: "Installed", tone: "info" },
    enabled: { label: "Enabled", tone: "positive" },
    disabled: { label: "Disabled", tone: "neutral" },
    deleted: { label: "Deleted", tone: "neutral" },
    error: { label: "Error", tone: "danger" },
    unknown: { label: raw || "Unknown", tone: "neutral" },
  };
  return map[status];
}

export const PLAN_STATE: Record<PlanState, StatusInfo> = {
  stopped_no_credit: { label: "Stopped: no credit", tone: "danger" },
  blocked_by_admin: { label: "Blocked by admin", tone: "danger" },
  pending_first_use: { label: "Pending first use", tone: "info" },
  active: { label: "Active", tone: "positive" },
  expired: { label: "Expired", tone: "neutral" },
  ended: { label: "Ended", tone: "neutral" },
};

export const ORDER_STATUS: Record<OrderStatus, StatusInfo> = {
  pending: { label: "Pending", tone: "info" },
  completed: { label: "Completed", tone: "positive" },
  failed: { label: "Failed", tone: "danger" },
  needs_check: { label: "Being verified", tone: "warning" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const CREDIT_STATUS: Record<CreditStatus, StatusInfo> = {
  ok: { label: "OK", tone: "positive" },
  low: { label: "Low", tone: "warning" },
  critical: { label: "Critical", tone: "danger" },
  stopped: { label: "Stopped", tone: "danger" },
};

export const CHARGE_STATUS: Record<ChargeStatus, StatusInfo> = {
  accruing: { label: "Estimated", tone: "warning" },
  rated: { label: "Final", tone: "positive" },
  posted: { label: "Final", tone: "positive" },
};

export const TOPUP_STATUS: Record<TopupStatus, StatusInfo> = {
  pending: { label: "Pending", tone: "info" },
  approved: { label: "Approved", tone: "positive" },
  rejected: { label: "Rejected", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** Usage bars and rings: normal below 80%, warning 80–99%, danger at 100%. */
export function usageTone(fraction: number): "normal" | "warning" | "danger" {
  if (fraction >= 1) return "danger";
  if (fraction >= 0.8) return "warning";
  return "normal";
}

export type AlertStatusValue = "open" | "acknowledged" | "resolved";
export const ALERT_STATUS: Record<AlertStatusValue, StatusInfo> = {
  open: { label: "Open", tone: "warning" },
  acknowledged: { label: "Acknowledged", tone: "info" },
  resolved: { label: "Resolved", tone: "neutral" },
};

/** Alert types (spec 8.9; definitive list from the backend: BB-11). */
export const ALERT_TYPE_LABEL: Record<
  "usage_threshold" | "low_stock" | "credit_low" | "credit_critical" | "credit_stopped" | "order_needs_check" | "unpriced_network_usage" | "usage_rating_late" | "plan_held_by_daily_limit" | "outstanding_balance" | "price_list_changed",
  string
> = {
  usage_threshold: "Usage threshold",
  low_stock: "Low stock",
  credit_low: "Credit low",
  credit_critical: "Credit critical",
  credit_stopped: "Stopped: no credit",
  order_needs_check: "Order being verified",
  unpriced_network_usage: "Network with no price",
  usage_rating_late: "Late usage report",
  plan_held_by_daily_limit: "Daily sale limit",
  outstanding_balance: "Outstanding amount",
  price_list_changed: "Price list changed",
};

/** Credit notification levels in the sent log (spec 8.15a). */
export const NOTIFY_LEVEL_STATUS: Record<"low" | "critical" | "stopped" | "resumed" | "personal" | "summary", StatusInfo> = {
  low: { label: "Low", tone: "warning" },
  critical: { label: "Critical", tone: "danger" },
  stopped: { label: "Stopped", tone: "danger" },
  resumed: { label: "Resumed", tone: "positive" },
  personal: { label: "Own alert", tone: "info" },
  summary: { label: "Daily summary", tone: "neutral" },
};

/** Delivery of a notification. */
export const DELIVERY_STATUS: Record<"queued" | "sent" | "delivered" | "read" | "bounced" | "failed", StatusInfo> = {
  queued: { label: "Queued", tone: "neutral" },
  sent: { label: "Sending", tone: "info" },
  delivered: { label: "Delivered", tone: "positive" },
  read: { label: "Read", tone: "positive" },
  bounced: { label: "Bounced", tone: "danger" },
  failed: { label: "Failed", tone: "danger" },
};
