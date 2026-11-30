"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { TemplateStatusChip } from "@/components/platform/zone-bits";
import { useAction } from "@/hooks/use-action";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { formatMoney, formatPerGb } from "@/lib/platform/money";
import type { SponsorId } from "@/lib/platform/sponsors";
import type { PriceRange, ZoneMovePreview } from "@/lib/platform/types";
import { cn } from "@/lib/utils";

const range = (r: PriceRange | null) => (r ? (Math.abs(r.max - r.min) < 0.005 ? formatPerGb(r.min / 1024) : `${formatPerGb(r.min / 1024)}–${formatPerGb(r.max / 1024)}`) : "No price");

/**
 * "Move templates to this zone" (admin). `source: "built-from"`: the templates
 * on the zone this one is a new version of (all ticked). `source: "pick"`:
 * any template of the same sponsor on another zone (none ticked). Each row
 * shows the price range per GB and the reserve (hold) before and after; new packages
 * use the new zone. The old zone shows as Unused once no template uses it.
 */
export function ZoneMoveDialog({
  open,
  onOpenChange,
  zone,
  source,
  onMoved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  zone: { id: string; name: string; sponsor: SponsorId };
  source: "built-from" | "pick";
  onMoved?: (moved: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-3rem)] flex-col sm:max-w-3xl">
        {open ? <MoveBody zone={zone} source={source} onDone={(n) => (onMoved?.(n), onOpenChange(false))} onCancel={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function MoveBody({ zone, source, onDone, onCancel }: { zone: { id: string; name: string; sponsor: SponsorId }; source: "built-from" | "pick"; onDone: (n: number) => void; onCancel: () => void }) {
  const candidates = useResource(() => catalogueApi.listPlans({ sponsor: zone.sponsor }), ["move-candidates", zone.id, zone.sponsor], source === "pick");
  const ids = useMemo(() => (source === "pick" ? (candidates.data ?? []).filter((p) => p.zoneId !== zone.id).map((p) => p.id) : undefined), [source, candidates.data, zone.id]);
  const ready = source === "built-from" || !!candidates.data;
  const preview = useResource(() => catalogueApi.previewMoveTemplates(zone.id, ids), ["move-preview", zone.id, ids ?? null], ready);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const { run, pending } = useAction();
  const rows = preview.data?.templates ?? [];
  // the templates on the old zone start ticked; picking from other zones starts empty
  const chosen = picked ?? new Set(source === "built-from" ? rows.map((r) => r.id) : []);
  const toggle = (id: string, on: boolean) => setPicked(() => (on ? new Set(chosen).add(id) : new Set([...chosen].filter((x) => x !== id))));
  const oldZones = [...new Set(rows.filter((r) => chosen.has(r.id)).map((r) => r.fromZone))];

  const confirm = async () => {
    const r = await run(() => catalogueApi.moveTemplates(zone.id, [...chosen]), { success: (x) => `${x.moved} template${x.moved === 1 ? "" : "s"} moved to ${zone.name}` });
    if (r.ok) onDone(r.result.moved);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Move templates to {zone.name}</DialogTitle>
        <DialogDescription>
          New packages from the templates you choose use {zone.name}. Packages already assigned keep working. A zone shows as Unused once no template uses it.
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-6 mt-2 min-h-0 flex-1 overflow-y-auto px-6" data-testid="zone-move-list">
        {!preview.data ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : !rows.length ? (
          <p className="py-6 text-center text-body text-fg-3">{source === "built-from" ? "No template uses the zone this one was built from." : `No other ${zone.sponsor} templates to move.`}</p>
        ) : (
          <table className="w-full text-body" aria-label="Templates to move">
            <thead className="text-left text-small text-fg-3">
              <tr className="[&>th]:px-2 [&>th]:py-2 [&>th]:font-medium">
                <th className="w-8" />
                <th>Template</th>
                <th className="text-right">Price per GB (supplier)</th>
                <th className="text-right">Reserve</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <MoveRow key={t.id} t={t} checked={chosen.has(t.id)} onChange={(on) => toggle(t.id, on)} />
              ))}
            </tbody>
          </table>
        )}
      </div>
      {chosen.size ? (
        <p className="mt-3 text-small text-fg-3" role="status">
          {chosen.size} template{chosen.size === 1 ? "" : "s"} will move from {oldZones.join(", ")}.
        </p>
      ) : null}
      <DialogFooter className="mt-2 border-t border-border pt-3">
        <Button variant="ghost" onClick={onCancel}>
          {source === "built-from" ? "Not now" : "Cancel"}
        </Button>
        <Button disabled={pending || chosen.size === 0} onClick={confirm}>
          Move {chosen.size || ""} template{chosen.size === 1 ? "" : "s"}
        </Button>
      </DialogFooter>
    </>
  );
}

function MoveRow({ t, checked, onChange }: { t: ZoneMovePreview["templates"][number]; checked: boolean; onChange: (on: boolean) => void }) {
  const holdDelta = Number(t.after.hold) - Number(t.before.hold);
  return (
    <tr className="border-t border-border/60 align-top [&>td]:px-2 [&>td]:py-2">
      <td>
        <Checkbox checked={checked} onCheckedChange={(c) => onChange(c === true)} aria-label={`Move ${t.name}`} />
      </td>
      <td>
        <span className="flex flex-wrap items-center gap-2 font-medium">
          {t.name} <TemplateStatusChip status={t.status} />
        </span>
        <span className="text-small text-fg-3">
          from {t.fromZone} · {t.activePackages} active package{t.activePackages === 1 ? "" : "s"}
        </span>
      </td>
      <td className="text-right tabular">
        <span className="text-fg-3">{range(t.before.perGb)}</span>
        <ArrowRight className="mx-1 inline size-3.5 text-fg-3" strokeWidth={1.5} aria-label="to" />
        <span>{range(t.after.perGb)}</span>
      </td>
      <td className="text-right tabular">
        <span className="text-fg-3">{formatMoney(t.before.hold)}</span>
        <ArrowRight className="mx-1 inline size-3.5 text-fg-3" strokeWidth={1.5} aria-label="to" />
        <span className={cn(holdDelta < 0 ? "text-accent" : holdDelta > 0 ? "text-warning" : undefined)}>{formatMoney(t.after.hold)}</span>
      </td>
    </tr>
  );
}
