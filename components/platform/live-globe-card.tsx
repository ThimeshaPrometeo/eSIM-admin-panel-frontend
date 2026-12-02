"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Minus, Plus, RotateCcw, X } from "lucide-react";
import { countryFlag } from "@/lib/platform/coverage";
import { useI18n, type T } from "@/lib/i18n";
import type { LiveEvent } from "@/lib/platform/types";
import { cn } from "@/lib/utils";
import { LiveGlobe } from "./three/lazy";

/** Ticks every few seconds (for "updated … ago" and relative times). */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * The dashboard's live view: the globe with countries glowing by usage (the
 * chosen measure), signals travelling between this month's top countries
 * (four at once, a new one about every second; with a country in focus
 * they run to and from it), and the newest events below. Drag to turn, scroll or pinch to zoom, hover a country
 * for its figure. Clicking a country focuses the whole dashboard on it (the
 * caller filters every card); the globe turns to it and a spotlight shows its
 * figures, with "Show all countries" to go back. It keeps spinning on its own
 * (`live`), and picks the spin up again after a drag unless a country is in focus.
 */
export type Spotlight = {
  iso2: string;
  name: string;
  stats: { label: string; value: string; tone?: "good" | "muted" }[];
  href: string;
};
export function LiveGlobeCard({
  values,
  format,
  nameOf,
  live,
  signals,
  generatedAt,
  selected,
  onSelect,
  spotlight,
  className,
}: {
  /** Value per country for the glow (the brightest is the largest). */
  values: Record<string, number>;
  format: (v: number) => string;
  nameOf: (iso2: string) => string;
  live: LiveEvent[] | null;
  /** Top countries by data this month, most used first: the signals run among them. */
  signals: string[];
  /** When the data was computed: "Updated 12 s ago". */
  generatedAt: string | null;
  /** The country in focus (the dashboard's country filter). */
  selected: string | null;
  onSelect: (iso2: string | null) => void;
  /** The focused country's figures (null while loading or with no focus). */
  spotlight?: Spotlight | null;
  className?: string;
}) {
  const now = useNow(5000);
  const { t, country, relative, name } = useI18n();
  const [hover, setHover] = useState<string | null>(null);
  const [zoomReq, setZoomReq] = useState<{ id: number; action: "in" | "out" | "reset" } | undefined>(undefined);
  const zoom = (action: "in" | "out" | "reset") => setZoomReq((r) => ({ id: (r?.id ?? 0) + 1, action }));
  // memoised: the globe re-shades only when the figures change
  const weights = useMemo(() => {
    const max = Math.max(0, ...Object.values(values));
    return Object.fromEntries(
      Object.entries(values)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => [k, 0.3 + 0.7 * Math.sqrt(v / max)]),
    );
  }, [values]);
  // keyed by the countries, not the list: a refresh with the same places keeps the signals running
  const signalKey = signals.join(",");
  const pool = useMemo(() => (signalKey ? signalKey.split(",") : []), [signalKey]);
  const ago = generatedAt
    ? Math.max(0, Math.round((now - Date.parse(generatedAt)) / 1000))
    : null;
  // three lines: the two newest events, and the newest sale if it isn't one of them (newest first)
  const feed = useMemo(() => {
    const all = live ?? [];
    const pick = all.slice(0, 2);
    const sale = all.find((e) => e.kind === "sale");
    const extra = sale && !pick.includes(sale) ? sale : all[2];
    return (extra ? [...pick, extra] : pick).sort((a, b) =>
      b.at.localeCompare(a.at),
    );
  }, [live]);
  // the small hover label: another country while one is in focus, or any country without focus
  const hoverLabel =
    hover && hover !== selected ? hover : !selected ? hover : null;

  return (
    <section
      className={cn(
        "glass-card relative flex min-h-0 min-w-0 flex-col overflow-hidden p-0",
        className,
      )}
      aria-label={t("Live activity")}
    >
      <header className="relative z-10 flex items-center justify-between gap-2 px-3.5 pt-3">
        <h2 className="flex items-center gap-2 text-body font-semibold">
          <span className="si-live-dot !size-1.5" aria-hidden="true" />
          {t("Live")}
        </h2>
        <span className="text-[11px] text-fg-3 tabular" aria-live="off">
          {ago === null
            ? "…"
            : ago < 60
              ? t("Updated {n} s ago", { n: ago })
              : t("Updated {n} min ago", { n: Math.floor(ago / 60) })}
        </span>
      </header>
      <div className="relative min-h-[120px] flex-1">
        <LiveGlobe
          mode="interactive"
          look="map"
          live
          weights={weights}
          arcPool={pool}
          arcHub={selected}
          arcSlots={4}
          selectedCountry={selected}
          focusCountry={selected}
          // only countries with usage can be focused; clicking the focused one again shows all
          onSelectCountry={(iso) =>
            iso === selected
              ? onSelect(null)
              : (values[iso] ?? 0) > 0
                ? onSelect(iso)
                : undefined
          }
          onHoverCountry={setHover}
          initialView={[30, 25]}
          spin={0.07}
          zoomRequest={zoomReq}
        />
        {hoverLabel ? (
          <div
            className={cn(
              "glass-pop pointer-events-none absolute z-10 rounded-[10px] px-2.5 py-1 text-small",
              selected ? "bottom-6 left-3" : "left-3 top-1",
            )}
          >
            <span aria-hidden="true" className="mr-1">
              {countryFlag(hoverLabel)}
            </span>
            <span className="text-fg">{nameOf(hoverLabel)}</span>
            {(values[hoverLabel] ?? 0) > 0 ? (
              <>
                <span className="ml-2 font-semibold text-fg tabular">
                  {format(values[hoverLabel]!)}
                </span>
                <span className="ml-2 text-[11px] text-fg-3">
                  {t("Click to focus")}
                </span>
              </>
            ) : (
              <span className="ml-2 text-[11px] text-fg-3">
                {t(selected ? "Show all to compare" : "No usage in this period")}
              </span>
            )}
          </div>
        ) : null}
        <p className="pointer-events-none absolute bottom-2 left-3 text-[10px] text-fg-3">{t(selected ? "Click another country to switch" : "Click a country to focus")}</p>
        <div className="glass-pop absolute bottom-1.5 right-2 z-10 flex items-center gap-0.5 rounded-full p-0.5" role="toolbar" aria-label={t("Globe zoom")}>
          {(
            [
              ["in", "Zoom in", Plus],
              ["out", "Zoom out", Minus],
              ["reset", "Reset the view", RotateCcw],
            ] as const
          ).map(([action, label, Icon]) => (
            <button
              key={action}
              type="button"
              onClick={() => zoom(action)}
              aria-label={t(label)}
              title={t(label)}
              className="grid size-6 place-items-center rounded-full text-fg-2 transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon className={action === "reset" ? "size-3" : "size-3.5"} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
      {selected ? (
        // the focused country's figures replace the feed, so the globe itself stays in view
        <div
          className="relative z-10 border-t border-border/60 px-3.5 py-2"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 text-small">
            <span aria-hidden="true">{countryFlag(selected)}</span>
            <span className="min-w-0 flex-1 truncate font-semibold text-fg">
              {spotlight?.name ?? nameOf(selected)}
            </span>
            {spotlight ? (
              <Link
                href={spotlight.href}
                className="inline-flex shrink-0 items-center gap-0.5 rounded text-[11px] font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
              >
                {t("Usage")}
                <ArrowRight
                  className="size-3"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => onSelect(null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-fg-2 transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-primary"
            >
              <X className="size-3" strokeWidth={2} aria-hidden="true" />
              {t("Show all countries")}
            </button>
          </div>
          <dl className="mt-1 grid grid-cols-4 gap-x-2 text-[11px]">
            {(spotlight?.stats ?? []).map((st) => (
              <div key={st.label} className="min-w-0">
                <dt className="truncate text-fg-3">{st.label}</dt>
                <dd
                  className={cn(
                    "truncate font-semibold tabular",
                    st.tone === "good" ? "text-accent" : "text-fg",
                  )}
                >
                  {st.value}
                </dd>
              </div>
            ))}
            {!spotlight ? (
              <dd className="col-span-4 h-[30px] text-fg-3">{t("Loading…")}</dd>
            ) : null}
          </dl>
        </div>
      ) : (
        <ul
          className="relative z-10 flex flex-col gap-0.5 border-t border-border/60 px-3.5 py-2"
          aria-label={t("Latest activity")}
        >
          {feed.map((e) => (
            <li
              key={e.id}
              className="flex min-w-0 items-center gap-2 text-[11px] leading-4"
            >
              <span aria-hidden="true">{countryFlag(e.iso2)}</span>
              <span className="min-w-0 flex-1 truncate text-fg-2">
                <span className="text-fg">{country(e.iso2, e.country)}</span> · {eventText(e.text, t, name)}
              </span>
              <span className="shrink-0 text-fg-3 tabular">
                {relative(e.at, new Date(now))}
              </span>
            </li>
          ))}
          {live && live.length === 0 ? (
            <li className="text-[11px] text-fg-3">{t("No recent activity")}</li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

/**
 * A live event's line from the API ("3GB package sold · Direct sale",
 * "eSIM using data on Vodafone") in the interface language. Product and
 * company names stay as they are.
 */
function eventText(text: string, t: T, name: (n: string) => string): string {
  const using = /^eSIM using data on (.+)$/.exec(text);
  if (using) return t("eSIM using data on {network}", { network: using[1]! });
  const sold = /^(.+?) sold(?: · (.+))?$/.exec(text);
  if (!sold) return text;
  const size = /^(.+) package$/.exec(sold[1]!);
  const what = size ? t("{size} package", { size: name(size[1]!) }) : name(sold[1]!);
  const who = sold[2] ? ` · ${t(sold[2])}` : "";
  return `${t("{what} sold", { what })}${who}`;
}
