"use client";

/**
 * Zone page: "Reserve per package". A package reserves enough from the
 * reseller's wallet for all its data on the zone's most expensive network, so
 * a few dear networks can make the reserve far larger than what a typical
 * package costs. When the most expensive price is above the spread threshold
 * times the median, the card says "High on this zone" and offers the two
 * fixes: a reserve set on the templates, or a zone without the dear networks.
 *
 * Wording: "reserve" in the UI (the code and API still say hold).
 */
import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, Settings2, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { GlassCard } from "@/components/platform/glass-card";
import { TemplateStatusChip } from "@/components/platform/zone-bits";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { countryFlag } from "@/lib/platform/coverage";
import { formatMoney } from "@/lib/platform/money";
import type { ZoneDetail } from "@/lib/platform/types";
import { formatPlanData } from "@/lib/platform/units";
import { reserveAdvice } from "@/lib/platform/zone-builder";
import { cn } from "@/lib/utils";

const SAMPLES = [1, 5, 10, 30] as const;

/** €/GB with two decimals. */
const perGb = (v: number) => `€${v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Plain amounts in a sentence: whole euros from €10, cents below. */
const euros = (v: number) => (v >= 10 ? `€${Math.round(v).toLocaleString("en-GB")}` : formatMoney(v));

export function ZoneReserveCard({ z, canEdit }: { z: ZoneDetail; canEdit: boolean }) {
  const [gb, setGb] = useState<(typeof SAMPLES)[number]>(5);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const a = reserveAdvice(z.networks, gb, z.defaultMarkupPercent, z.spreadThreshold);

  return (
    <GlassCard
      className={cn("@container flex flex-col gap-2 !p-4", a?.high && "ring-1 ring-[color-mix(in_oklab,var(--warning)_45%,transparent)]")}
      data-testid="zone-reserve"
      data-high={a?.high ? "true" : "false"}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-small font-medium text-fg-2">Reserve per package</h2>
          <p className="text-small text-fg-3">Based on the most expensive network in this zone</p>
        </div>
        {a?.high ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[color-mix(in_oklab,var(--warning)_45%,transparent)] bg-[color-mix(in_oklab,var(--warning)_10%,transparent)] px-2 py-0.5 text-small text-warning">
            <AlertTriangle className="size-3.5" strokeWidth={1.75} />
            High on this zone
          </span>
        ) : null}
      </div>

      {!a ? (
        <p className="text-body text-fg-3">No priced networks: templates on this zone need a reserve set on the template.</p>
      ) : (
        <div className="grid gap-x-5 gap-y-2 @lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <ol className="flex flex-col gap-0.5" aria-label="Most expensive networks">
              {a.top.map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-2 text-body">
                  <span className="min-w-0 truncate" title={`${n.operator} (${n.country})`}>
                    {countryFlag(n.iso2)} {n.operator}
                  </span>
                  <span className="shrink-0 tabular">{perGb(n.perGb)}/GB</span>
                </li>
              ))}
            </ol>
            <p className="text-small text-fg-3 tabular">
              Typical network: {perGb(a.medianPerGb)}/GB (median) · Most expensive: {perGb(a.maxPerGb)}/GB
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div role="radiogroup" aria-label="Example package size" className="inline-flex self-start whitespace-nowrap rounded-full border border-border p-0.5">
              {SAMPLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={gb === s}
                  onClick={() => setGb(s)}
                  className={cn("rounded-full px-2 py-0.5 text-small tabular transition-colors focus-visible:outline-2 focus-visible:outline-primary", gb === s ? "bg-surface-3 text-fg" : "text-fg-3 hover:text-fg")}
                >
                  {s} GB
                </button>
              ))}
            </div>
            {a.high ? (
              <p className="text-body" data-testid="zone-reserve-example">
                A {gb} GB package reserves <b className="tabular">{euros(a.sampleReserve)}</b> from a reseller&apos;s wallet ({z.defaultMarkupPercent}% markup), because we reserve enough for the
                most expensive network. A typical {gb} GB costs the reseller about <b className="tabular">{euros(a.sampleTypical)}</b>.
              </p>
            ) : (
              <p className="text-body" data-testid="zone-reserve-example">
                A {gb} GB package reserves <b className="tabular">{euros(a.sampleReserve)}</b> from a reseller&apos;s wallet ({z.defaultMarkupPercent}% markup), close to what it typically costs.
              </p>
            )}
          </div>
          {a.high && canEdit ? (
            <div className="flex flex-wrap gap-2 @lg:col-span-2">
              <Button size="sm" variant="secondary" onClick={() => setTemplatesOpen(true)} disabled={!z.templates.length}>
                <Settings2 strokeWidth={1.75} />
                Set a reserve on templates
              </Button>
              <Button size="sm" variant="secondary" asChild>
                <Link href={`/esim/zones/new?from=${z.id}&maxPerGb=${a.suggestedMaxPerGb.toFixed(2)}`}>
                  <SlidersHorizontal strokeWidth={1.75} />
                  Build a zone without expensive networks
                </Link>
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {canEdit ? <TemplatesReserveDialog z={z} open={templatesOpen} onOpenChange={setTemplatesOpen} /> : null}
    </GlassCard>
  );
}

/** "Set a reserve on templates": the templates on this zone with their reserve, each opening its Settings tab. */
function TemplatesReserveDialog({ z, open, onOpenChange }: { z: ZoneDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const plans = useResource(() => catalogueApi.listPlans({ zoneId: z.id }), ["zone-reserve-templates", z.id], open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Set a reserve on templates</DialogTitle>
          <DialogDescription>
            A template can reserve a set amount instead of enough for {z.name}&apos;s most expensive network. Usage is still charged per MB at each network&apos;s price. A lower reserve can run out on an expensive network:
            the package then stops until more is reserved.
          </DialogDescription>
        </DialogHeader>
        {!plans.data ? (
          <div className="flex flex-col gap-2">
            {z.templates.map((t) => (
              <Skeleton key={t.id} className="h-10" />
            ))}
          </div>
        ) : (
          <table className="w-full text-body" aria-label={`Templates on ${z.name}`}>
            <thead className="text-left text-small text-fg-3">
              <tr className="[&>th]:py-1.5 [&>th]:font-medium">
                <th>Template</th>
                <th className="text-right">Data</th>
                <th className="text-right">Reserve</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {plans.data.map((p) => (
                <tr key={p.id} className="border-t border-border/60 [&>td]:py-2">
                  <td>
                    <span className="flex items-center gap-2">
                      {p.name}
                      <TemplateStatusChip status={p.status} />
                    </span>
                  </td>
                  <td className="text-right tabular">{formatPlanData(p.dataBytes)}</td>
                  <td className="text-right tabular">
                    {formatMoney(p.holdOverride ?? p.defaultHold)}
                    <span className="block text-small text-fg-3">{p.holdOverride ? "set on the template" : "calculated"}</span>
                  </td>
                  <td className="pl-3 text-right">
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={`/esim/plans/${p.id}?tab=settings`}>Change</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
