import type { TemplateInput } from "./template-form";
import type { Plan } from "./types";

/** A template's current values as API input (in-place edits on the detail page, "Create similar"). */
export function planToInput(p: Plan): TemplateInput {
  return {
    name: p.name,
    sponsor: p.sponsor,
    zoneId: p.zoneId,
    costEur: p.costEur === null ? null : Number(p.costEur),
    priority: p.priority,
    destinationList: p.destinationList,
    hotspot: p.hotspot,
    validityDays: p.validityDays,
    dataBytes: p.dataBytes,
    throttling: p.throttling,
    recurring: p.recurring,
    holdOverride: p.holdOverride === null ? null : Number(p.holdOverride),
    status: p.status,
    allowedResellerIds: p.allowedResellerIds,
  };
}
