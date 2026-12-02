"use client";

import Link from "next/link";
import { CopyButton } from "./fields";
import { countryFlag } from "@/lib/platform/coverage";
import { esimDisplayName } from "@/lib/platform/esim-rules";
import type { EsimLastSeen } from "@/lib/platform/types";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

type Named = { id?: string; iccid: string; customerName?: string | null; label?: string | null };

/**
 * An eSIM in a list: its display name ("Nimal Perera · Italy trip", else
 * "eSIM ••• 6789") and the full ICCID in mono with a copy button underneath.
 */
export function EsimNameCell({ e, href, className }: { e: Named; href?: string; className?: string }) {
  const name = esimDisplayName(e);
  return (
    <span className={cn("flex min-w-0 flex-col", className)}>
      {href ? (
        <Link href={href} onClick={(ev) => ev.stopPropagation()} className="truncate text-body font-medium hover:text-primary" data-testid="esim-name">
          {name}
        </Link>
      ) : (
        <span className="truncate text-body font-medium" data-testid="esim-name">
          {name}
        </span>
      )}
      <span className="flex items-center gap-0.5 text-fg-3">
        <span className="font-mono text-[11px] tabular" data-testid="esim-iccid">
          {e.iccid}
        </span>
        <CopyButton value={e.iccid} label="Copy ICCID" className="size-6 [&_svg]:size-3" />
      </span>
    </span>
  );
}

/** "🇮🇹 Italy · Vodafone · 2 h ago", or "Not used yet". Country and network only. */
export function LastSeenText({ seen, className }: { seen: EsimLastSeen | null; className?: string }) {
  const { t, country, relative } = useI18n();
  if (!seen) return <span className={cn("text-fg-3", className)}>{t("Not used yet")}</span>;
  // a long network name shortens; the time always shows
  const where = `${country(seen.iso2, seen.country)} · ${seen.operator}`;
  const ago = relative(seen.at, new Date());
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)} data-testid="last-seen" title={`${where} · ${ago}`}>
      <span aria-hidden="true">{countryFlag(seen.iso2)}</span>
      <span className="min-w-0 truncate">{where}</span>
      <span className="shrink-0 whitespace-nowrap text-fg-2">· {ago}</span>
    </span>
  );
}
