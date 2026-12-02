import type { PlanState } from "./status";

/** Plans that are current on an eSIM (running, not started, stopped: no credit, or blocked), as opposed to expired or ended. */
export const LIVE_PLAN_STATES: PlanState[] = ["active", "pending_first_use", "stopped_no_credit", "blocked_by_admin"];

export function isLive(state: PlanState) {
  return LIVE_PLAN_STATES.includes(state);
}
