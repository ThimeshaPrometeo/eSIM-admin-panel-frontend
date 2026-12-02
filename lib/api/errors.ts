/**
 * API errors (CONVENTIONS §10). The backend answers `{ error: { code,
 * message, details } }`; demo mode throws the same codes so error UI is
 * built once. NO_CREDIT (sales blocked at the stop threshold) carries its
 * own message with the credit and outstanding amount. `errorMessage` turns a code into plain words that say what
 * happened and how to fix it.
 */
import { tr } from "@/lib/i18n/translate";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ApiError";
  }
}

const MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "Your session has ended. Sign in again.",
  INVALID_CREDENTIALS: "That username or password isn't right. After 10 failed attempts the account locks for 15 minutes.",
  INVITE_PENDING: "This account hasn't been set up yet. Use the invitation link we emailed you, or ask your administrator to send it again.",
  INVITE_EXPIRED: "This invitation has expired or was already used. Ask your administrator to send a new one.",
  RESET_LINK_EXPIRED: "This reset link has expired or was already used. Ask for a new one.",
  ACCOUNT_LOCKED: "This account is locked after 10 failed attempts. Try again in 15 minutes.",
  ACCOUNT_DISABLED: "This account is disabled. Ask your administrator.",
  INVALID_CODE: "That code isn't right. Check your authenticator app and try again.",
  MFA_LOCKED: "Too many wrong codes. Wait a few minutes, then try again.",
  RATE_LIMITED: "Too many requests. Wait a few minutes, then try again.",
  RUNWAY_THRESHOLDS: "The critical number of days must be below the warning.",
  CREDIT_THRESHOLDS: "Critical must be above 0% and below Low; Low can be at most 100%, and the stop threshold can't be below €0.",
  PASSWORD_TOO_SHORT: "Use at least 10 characters.",
  FORBIDDEN: "You don't have access to this.",
  NOT_FOUND: "We couldn't find that. It may have been removed, or it's outside your access.",
  END_OF_LIFE_FINAL: "This eSIM is at end of life. Only the supplier can re-enable it.",
  DAILY_LIMIT_REACHED: "Today's sale limit is reached. Try again tomorrow.",
  SALE_CAP_REACHED: "The total sale cap is reached. Ask an administrator.",
  RESELLER_SUSPENDED: "This reseller is suspended, so nothing can be sold.",
  NOT_PENDING: "This request was already decided.",
  REACTIVATE_NOT_ALLOWED: "Only an administrator can lift this suspension.",
  USERNAME_TAKEN: "That username is already used.",
  DUPLICATE_DISCOUNT: "This reseller already has a discount for that package template.",
  GRANT_ABOVE_ENVELOPE: "One of these permissions is more than the reseller has.",
  DEMO_ONLY: "This works in demo mode only.",
  NETWORK: "We couldn't reach the server. Check your connection and try again.",
};

export function errorMessage(e: unknown): string {
  // in the interface language; a server message without an entry shows as sent
  if (e instanceof ApiError) return tr(MESSAGES[e.code] ?? e.message ?? "Something went wrong. Try again.");
  return tr("Something went wrong. Try again.");
}

/** Seconds to wait before retrying, from a 429 (`details.retryAfterSeconds`); null when not given. */
export function retryAfterSeconds(e: unknown): number | null {
  if (!(e instanceof ApiError) || e.status !== 429) return null;
  const v = e.details?.retryAfterSeconds;
  return typeof v === "number" && v > 0 ? v : null;
}
