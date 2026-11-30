/**
 * Price list files (Excel and PDF), grouped by country: one country line with
 * its networks and price range, then its networks. "reseller" files carry
 * only the reseller's prices (sent to a reseller, or a reseller's own
 * download); "internal" files add supplier cost, markup, discount, profit and
 * margin for admin/staff.
 */
import { exportPdf, exportXlsx, type ExportColumn, type Watermark } from "@/lib/exports";
import { formatDate, formatDateTime } from "@/lib/platform/dates";
import { formatEurRange, formatGbRange, formatPercentRange, groupByCountry, type CountryGroup } from "@/lib/platform/price-list";
import type { PriceList, PriceListRow } from "@/lib/platform/types";

type Line = { kind: "country"; g: CountryGroup } | { kind: "network"; g: CountryGroup; r: PriceListRow };

const gb2 = (perMb: number | null | undefined) => (perMb === null || perMb === undefined ? "Unavailable" : Math.round(perMb * 1024 * 100) / 100);
const mb4 = (perMb: number | null | undefined) => (perMb === null || perMb === undefined ? "Unavailable" : Number(perMb.toPrecision(4)));
const eur2 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);
const pct1 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 10) / 10);
const tech = (x: { lte: boolean; nr: boolean }) => [x.lte && "4G", x.nr && "5G"].filter(Boolean).join(", ") || "—";
const networks = (g: CountryGroup) => `${g.rows.length} network${g.rows.length === 1 ? "" : "s"}${g.priced < g.rows.length ? ` (${g.priced} priced)` : ""}`;

function columns(audience: "reseller" | "internal"): ExportColumn<Line>[] {
  const base: ExportColumn<Line>[] = [
    { header: "Country", value: (l) => (l.kind === "country" ? l.g.country : ""), width: 22 },
    { header: "Network", value: (l) => (l.kind === "country" ? networks(l.g) : l.r.operator), width: 30 },
    { header: "MCC-MNC", value: (l) => (l.kind === "country" ? "" : l.r.mccMnc), width: 11 },
    { header: "Technology", value: (l) => tech(l.kind === "country" ? l.g : l.r), width: 11 },
  ];
  const price: ExportColumn<Line>[] = [
    { header: "Price €/GB", value: (l) => (l.kind === "country" ? formatGbRange(l.g.price) : gb2(l.r.pricePerMb)), width: 16 },
    { header: "Price €/MB", value: (l) => (l.kind === "country" ? "" : mb4(l.r.pricePerMb)), width: 13 },
  ];
  if (audience === "reseller") return [...base, ...price];
  return [
    ...base,
    { header: "Supplier €/GB", value: (l) => (l.kind === "country" ? formatGbRange(l.g.cost) : gb2(l.r.costPerMb)), width: 16 },
    { header: "Markup %", value: (l) => (l.kind === "country" ? formatPercentRange(l.g.markup) : pct1(l.r.markupPercent)), width: 10 },
    { header: "Discount %", value: (l) => (l.kind === "country" ? formatPercentRange(l.g.discount) : pct1(l.r.discountPercent)), width: 10 },
    ...price,
    { header: "Profit €/GB", value: (l) => (l.kind === "country" ? formatEurRange(l.g.profitPerGb) : eur2(l.r.profitPerGb)), width: 16 },
    { header: "Margin %", value: (l) => (l.kind === "country" ? formatPercentRange(l.g.margin) : pct1(l.r.marginPercent)), width: 12 },
  ];
}

export async function exportPriceList(opts: {
  format: "xlsx" | "pdf";
  list: PriceList;
  /** The networks to include (already filtered). */
  rows: PriceListRow[];
  audience: "reseller" | "internal";
  /** Whose prices: "Lanka Roam Travels", "Retail (direct sales)", or null for the viewer's own. */
  forName: string | null;
  watermark: Watermark;
}) {
  const lines: Line[] = groupByCountry(opts.rows.filter((r) => r.iso2 !== "--")).flatMap((g) => [{ kind: "country" as const, g }, ...g.rows.map((r) => ({ kind: "network" as const, g, r }))]);
  const cols = columns(opts.audience);
  const slug = (opts.forName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const base = `price-list${slug ? `-${slug}` : ""}-${new Date().toISOString().slice(0, 10)}`;
  const title = opts.forName ? `Price list: ${opts.forName}` : "Price list";
  if (opts.format === "xlsx") return exportXlsx(`${base}.xlsx`, "Price list", cols, lines, { groupRow: (l) => l.kind === "country" });
  const countries = lines.filter((l) => l.kind === "country").length;
  const subtitle =
    opts.audience === "reseller"
      ? `Price per GB, charged per MB used at the price of the network the phone is on · ${countries} countries · prices as of ${formatDate(opts.list.syncedAt)} · unavailable networks have no price`
      : `Supplier price list version ${opts.list.version} · synced ${formatDateTime(opts.list.syncedAt)} · ${countries} countries · price = supplier × (1 + markup) × (1 − discount)`;
  return exportPdf({
    fileName: `${base}.pdf`,
    title,
    subtitle,
    columns: cols,
    rows: lines,
    watermark: opts.watermark,
    groupRow: (l) => l.kind === "country",
    rightAligned: ["Price €/GB", "Price €/MB", "Supplier €/GB", "Markup %", "Discount %", "Profit €/GB", "Margin %"],
  });
}
