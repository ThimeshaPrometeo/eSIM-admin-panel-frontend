"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePlatform } from "@/contexts/platform-context";
import { useResource } from "@/hooks/use-resource";
import { logDownload } from "@/lib/api/audit";
import { errorMessage } from "@/lib/api/errors";
import { financeApi, type ChargeQuery } from "@/lib/api/finance";
import { exportPdf } from "@/lib/exports";
import { currentLang, localizeName, numberLocale, tr, useI18n, type T } from "@/lib/i18n";
import { formatDate } from "@/lib/platform/dates";
import { formatMoney } from "@/lib/platform/money";
import type { InvoiceDetail, InvoiceSummary } from "@/lib/platform/types";
import { ChargeBreakdownSheet } from "./charge-breakdown";
import { EstimatedChip } from "./status-chip";

const KIND_LABEL = { statement: "Statement", receipt: "Receipt", invoice: "Invoice" } as const;

function monthName(period: string, locale: string) {
  return new Date(`${period}-01T00:00:00Z`).toLocaleString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
}

/** A document's title in the interface language ("Statement, March 2026", "Top-up receipt", "Direct sale, <template>"). */
export function invoiceTitle(d: Pick<InvoiceSummary, "kind" | "title" | "period">, t: T, name: (n: string) => string, locale: string): string {
  if (d.kind === "statement" && d.period) return t("Statement, {month}", { month: monthName(d.period, locale) });
  if (d.title.startsWith("Direct sale, ")) return t("Direct sale, {name}", { name: name(d.title.slice("Direct sale, ".length)) });
  return t(d.title);
}

/** A receipt or invoice line in the interface language. */
function lineLabel(label: string, t: T, name: (n: string) => string): string {
  if (label.startsWith("eSIM with ")) return t("eSIM with {name}", { name: name(label.slice("eSIM with ".length)) });
  return t(label);
}

/** PDF of a document, with the "Downloaded by" watermark (spec 8.22); downloads are audit-logged. */
export async function downloadInvoicePdf(d: InvoiceDetail, who: { fullName: string; username: string }) {
  const locale = numberLocale();
  const name = (n: string) => localizeName(currentLang(), n);
  const rows: { a: string; b: string; c: string; d: string }[] =
    d.kind === "statement"
      ? [
          ...d.usage.map((u) => ({ a: formatDate(u.date), b: tr(u.estimated ? "Usage: {name} (estimated)" : "Usage: {name}", { name: name(u.planName) }), c: `${u.mb.toLocaleString(locale, { maximumFractionDigits: 1 })} MB`, d: (-u.amount).toFixed(2) })),
          ...d.topups.map((t) => ({ a: formatDate(t.date), b: tr("Top-up {reference}", { reference: t.reference }), c: "", d: t.amount.toFixed(2) })),
          { a: "", b: tr("Opening credit"), c: "", d: d.totals.opening.toFixed(2) },
          { a: "", b: tr("Top-ups"), c: "", d: d.totals.topups.toFixed(2) },
          { a: "", b: tr("Usage charges"), c: "", d: (-d.totals.usage).toFixed(2) },
          ...(d.totals.outstanding ? [{ a: "", b: tr("Usage after the stop (outstanding)"), c: "", d: d.totals.outstanding.toFixed(2) }] : []),
          ...(d.totals.other ? [{ a: "", b: tr("Other movements"), c: "", d: d.totals.other.toFixed(2) }] : []),
          { a: "", b: tr("Closing credit"), c: "", d: d.totals.closing.toFixed(2) },
        ]
      : d.lines.map((l) => ({ a: formatDate(d.issuedAt), b: lineLabel(l.label, tr, name), c: "", d: l.amount.toFixed(2) }));
  await exportPdf({
    fileName: `${d.number}.pdf`,
    title: `${tr(KIND_LABEL[d.kind])} ${d.number}`,
    subtitle: `${d.resellerName ?? tr("Direct sale")}${d.period ? ` · ${monthName(d.period, locale)}` : ""} · ${tr("issued {date}", { date: formatDate(d.issuedAt) })} · EUR · ${d.taxWording}`,
    columns: [
      { header: tr("Date"), value: (r: (typeof rows)[number]) => r.a },
      { header: tr("Description"), value: (r: (typeof rows)[number]) => r.b },
      { header: tr("Data"), value: (r: (typeof rows)[number]) => r.c },
      { header: tr("Amount (EUR)"), value: (r: (typeof rows)[number]) => r.d },
    ],
    rows,
    watermark: who,
    watermarkOn: d.watermark,
  });
  await logDownload(d.kind, d.number);
}

/** A document in a side sheet: statement lines per plan per day (each opens its charge breakdown), top-ups, outstanding usage after a stop. */
export function InvoiceSheet({ doc, onOpenChange }: { doc: InvoiceSummary | null; onOpenChange: (o: boolean) => void }) {
  const { me } = usePlatform();
  const { t, name, locale } = useI18n();
  const { data } = useResource(() => financeApi.getInvoice(doc!.id), [doc?.id], !!doc);
  const [explain, setExplain] = useState<ChargeQuery | null>(null);
  const walletId = doc?.resellerId ? `w-${doc.resellerId}` : null;
  return (
    <>
      <Sheet open={!!doc} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-[min(760px,96vw)] overflow-y-auto">
          <SheetTitle>
            {doc ? `${t(KIND_LABEL[doc.kind])} ${doc.number}` : ""}
          </SheetTitle>
          {!data ? (
            <Skeleton className="h-72" />
          ) : (
            <div className="flex flex-col gap-5">
              <SheetDescription>
                {`${invoiceTitle(data, t, name, locale)} · ${data.resellerName ?? t("Direct sale")} · ${t("issued {date}", { date: formatDate(data.issuedAt) })}`}
              </SheetDescription>
              {data.kind === "statement" ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <Total label={t("Opening credit")} value={formatMoney(data.totals.opening)} />
                    <Total label={t("+ Top-ups")} value={formatMoney(data.totals.topups)} />
                    <Total label={t("− Usage charges")} value={formatMoney(data.totals.usage)} />
                    <Total label={t("= Closing credit")} value={formatMoney(data.totals.closing)} strong />
                  </div>
                  <p className="text-small text-fg-2">
                    {data.totals.other ? `${t("Other movements (adjustments) {amount}.", { amount: formatMoney(data.totals.other) })} ` : ""}
                    {t("Usage is charged per MB used, at the price of the network the phone was on. Each line is one package on one day; open it to see the networks and rates behind it.")}
                    {data.totals.outstanding ? ` ${t("{amount} of usage was reported after the credit ran out; it was recorded as outstanding and paid from the next top-up.", { amount: formatMoney(data.totals.outstanding) })}` : ""}
                  </p>
                  <div className="glass-card overflow-hidden">
                    <Table containerClassName="max-h-[46dvh]">
                      <TableHeader>
                        <tr>
                          <TableHead>Day</TableHead>
                          <TableHead>Package</TableHead>
                          <TableHead className="text-right">Data</TableHead>
                          <TableHead className="text-right">Charge</TableHead>
                        </tr>
                      </TableHeader>
                      <TableBody>
                        {data.usage.map((u, i) => (
                          <TableRow key={i} className="cursor-pointer" onClick={() => walletId && setExplain({ walletId, date: u.date })}>
                            <TableCell className="text-fg-2">{formatDate(u.date)}</TableCell>
                            <TableCell>
                              <span className="flex items-center gap-2">
                                {name(u.planName)}
                                {u.estimated ? <EstimatedChip className="h-5 text-[11px]" /> : null}
                              </span>
                            </TableCell>
                            <TableCell className="text-right tabular">{u.mb.toLocaleString(locale, { maximumFractionDigits: 1 })} MB</TableCell>
                            <TableCell className="text-right font-medium tabular">{formatMoney(u.amount)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {data.topups.length ? (
                    <ul className="flex flex-col gap-1 text-body">
                      {data.topups.map((tp) => (
                        <li key={tp.reference} className="flex justify-between">
                          <span>
                            {formatDate(tp.date)} · {t("Top-up")} <span className="font-mono text-small">{tp.reference}</span>
                          </span>
                          <span className="tabular text-accent">+{formatMoney(tp.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : (
                <div className="glass-card flex flex-col gap-2 p-5">
                  {data.lines.map((l) => (
                    <p key={l.label} className="flex justify-between text-body">
                      <span>{lineLabel(l.label, t, name)}</span>
                      <span className="font-medium tabular">{formatMoney(l.amount)}</span>
                    </p>
                  ))}
                </div>
              )}
              <p className="text-small text-fg-3">{data.taxWording}</p>
              <Button
                className="self-start"
                onClick={async () => {
                  if (!me) return;
                  try {
                    await downloadInvoicePdf(data, me);
                    toast.success(t("PDF downloaded"));
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }}
              >
                <FileDown strokeWidth={1.5} />
                Download PDF
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
      <ChargeBreakdownSheet query={explain} onOpenChange={(o) => !o && setExplain(null)} />
    </>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`glass-card flex flex-col gap-1 p-4 ${strong ? "!border-[color-mix(in_oklab,var(--primary)_45%,transparent)]" : ""}`}>
      <span className="text-small text-fg-3">{label}</span>
      <span className="text-section font-semibold tabular">{value}</span>
    </div>
  );
}
