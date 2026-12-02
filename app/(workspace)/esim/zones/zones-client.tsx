"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { FitPage, useFit } from "@/components/platform/fit-page";
import { DemoZoneChip, FilterSelect, SearchInput } from "@/components/platform/fields";
import { EmptyState, PageHeader } from "@/components/platform/primitives";
import { PerGbRange, ZoneUseChip } from "@/components/platform/zone-bits";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { catalogueApi } from "@/lib/api/catalogue";
import { SPONSORS, type SponsorId } from "@/lib/platform/sponsors";
import type { ZoneRow } from "@/lib/platform/types";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Location zones (admin/staff): the supplier's zones with their networks,
 * prices and the templates on them. Zones are never edited in place: a
 * changed zone is built as a new one ("Build a zone", or "Build a new version"
 * on a zone), then templates move to it. Unused zones can be hidden.
 */
export function ZonesClient() {
  const { t } = useI18n();
  const { me, rules } = usePermission();
  const canEdit = rules.canEditPlans(me);
  const [q, setQ] = useState("");
  const [sponsor, setSponsor] = useState<SponsorId | null>(null);
  const [showUnused, setShowUnused] = useState(true);
  const { data, loading, error } = useResource(() => catalogueApi.listZoneRows({ q, sponsor, includeUnused: showUnused }), [q, sponsor, showUnused], true, { keepPrevious: true });

  return (
    <FitPage>
      <PageHeader
        title="Location zones"
        description="The supplier's location zones: which networks a package template can use, and at what price. To change a zone, build a new one and move templates to it."
        actions={
          canEdit ? (
            <Button asChild>
              <Link href="/esim/zones/new">
                <Plus strokeWidth={1.75} />
                {t("Build a zone")}
              </Link>
            </Button>
          ) : null
        }
      />
      <ZonesTable rows={data} loading={loading && !data} error={!!error} q={q} setQ={setQ} sponsor={sponsor} setSponsor={setSponsor} showUnused={showUnused} setShowUnused={setShowUnused} />
    </FitPage>
  );
}

function ZonesTable({
  rows,
  loading,
  error,
  q,
  setQ,
  sponsor,
  setSponsor,
  showUnused,
  setShowUnused,
}: {
  rows: ZoneRow[] | undefined;
  loading: boolean;
  error: boolean;
  q: string;
  setQ: (v: string) => void;
  sponsor: SponsorId | null;
  setSponsor: (v: SponsorId | null) => void;
  showUnused: boolean;
  setShowUnused: (v: boolean) => void;
}) {
  const fit = useFit();
  const { t } = useI18n();
  return (
    <section className={cn("glass-card flex flex-col !p-0", fit && "min-h-0 flex-1")}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search zones by name or ID" />
        <FilterSelect label="Sponsor" value={sponsor} onChange={setSponsor} all="All sponsors" options={SPONSORS.map((s) => ({ value: s.id, label: s.id }))} />
        <label className="flex items-center gap-2 text-small font-medium text-fg-2">
          <Switch checked={showUnused} onCheckedChange={setShowUnused} aria-label={t("Show unused zones")} />
          {t("Show unused zones")}
        </label>
        <span className="ml-auto text-small text-fg-3">{rows ? t(rows.length === 1 ? "{n} zone" : "{n} zones", { n: rows.length }) : ""}</span>
      </div>
      <div className={cn("overflow-auto", fit && "min-h-0 flex-1")} data-testid="zones-scroller">
        {error ? (
          <EmptyState illustration="globe" title="Couldn't load the zones" description="Try again in a moment." />
        ) : loading ? (
          <div className="flex flex-col gap-2 p-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : !rows?.length ? (
          <EmptyState illustration="globe" title="No zones match" description="Try another search or sponsor, or show unused zones." />
        ) : (
          <table className="w-full min-w-[1040px] text-body" aria-label={t("Location zones")}>
            <thead className="sticky top-0 z-10 bg-[var(--surface-1)] text-left text-small text-fg-3 backdrop-blur">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:align-bottom [&>th]:font-medium">
                <th>{t("Zone")}</th>
                <th>{t("Supplier zone ID")}</th>
                <th>{t("Sponsor")}</th>
                <th>{t("Network profile")}</th>
                <th className="text-right">{t("Countries")}</th>
                <th className="text-right">{t("Networks")}</th>
                <th className="text-right">{t("Without price")}</th>
                <th className="text-right">{t("Supplier price per GB")}</th>
                <th>{t("Templates using it")}</th>
                <th>{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((z) => (
                <tr key={z.id} className="border-b border-border/60 align-top transition-colors hover:bg-surface-3/40 [&>td]:px-3 [&>td]:py-2.5" data-zone={z.name}>
                  <td className="font-medium">
                    <Link href={`/esim/zones/${z.id}`} className="hover:underline focus-visible:outline-2 focus-visible:outline-primary">
                      {z.name}
                    </Link>
                    {z.demoZone ? (
                      <span className="ml-2">
                        <DemoZoneChip />
                      </span>
                    ) : null}
                    {z.builtFrom ? <span className="block text-small font-normal text-fg-3">{t("New version of {name}", { name: z.builtFrom.name })}</span> : null}
                  </td>
                  <td className="font-mono text-small">{z.supplierZoneId}</td>
                  <td>{z.sponsor}</td>
                  <td className="font-mono text-small">{z.networkProfile}</td>
                  <td className="text-right tabular">{z.countryCount}</td>
                  <td className="text-right tabular">{z.networkCount}</td>
                  <td className={cn("text-right tabular", z.unpricedNetworks > 0 ? "text-warning" : "text-fg-3")}>{z.unpricedNetworks}</td>
                  <td className="text-right">
                    <PerGbRange stats={z.perGb} />
                  </td>
                  <td className="max-w-64">
                    {z.templates.length ? (
                      <TemplateLinks templates={z.templates} />
                    ) : (
                      <span className="text-fg-3">{t("None")}</span>
                    )}
                  </td>
                  <td>
                    <ZoneUseChip inUse={z.inUse} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

/** Up to three template links, the rest behind "+N". */
function TemplateLinks({ templates }: { templates: ZoneRow["templates"] }) {
  const shown = templates.slice(0, 3);
  const rest = templates.slice(3);
  const { t: tt, name } = useI18n();
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-small">
      {shown.map((t) => (
        <Link key={t.id} href={`/esim/plans/${t.id}`} className={cn("hover:underline focus-visible:outline-2 focus-visible:outline-primary", t.status !== "available" && "text-fg-3")}>
          {name(t.name)}
          {t.status !== "available" ? ` (${tt(t.status === "draft" ? "Draft" : "Retired")})` : ""}
        </Link>
      ))}
      {rest.length ? (
        <Tooltip content={rest.map((t) => name(t.name)).join(", ")}>
          <button type="button" className="text-fg-3 underline decoration-dotted underline-offset-4">
            +{rest.length}
          </button>
        </Tooltip>
      ) : null}
    </span>
  );
}
