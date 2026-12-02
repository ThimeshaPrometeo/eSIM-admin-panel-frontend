"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, FileDown, FileUp, Minus, Plus, Sheet as SheetIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { usePlatform } from "@/contexts/platform-context";
import { useAction } from "@/hooks/use-action";
import { useResource } from "@/hooks/use-resource";
import { logDownload } from "@/lib/api/audit";
import { catalogueApi } from "@/lib/api/catalogue";
import { errorMessage } from "@/lib/api/errors";
import { peopleApi } from "@/lib/api/people";
import { countryFlag } from "@/lib/platform/coverage";
import { formatPerGb } from "@/lib/platform/money";
import type { ImportedNetwork, PriceListImportPreview } from "@/lib/platform/types";
import { exportPriceList } from "@/lib/price-list-export";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PricingSimulator } from "./pricing-simulator";

// ------------------------------------------------------------------ simulate

export type SimulateTarget = { iso2: string; country: string; networkId: string | null; network: string | null; resellerId: string | null; forName: string; sponsor?: "SP05" | "SP06" };

/** The pricing simulator in a side panel, pre-filled with a country or network and the selected "Price for". */
export function SimulateSheet({ target, onClose }: { target: SimulateTarget | null; onClose: () => void }) {
  const { t, country } = useI18n();
  const place = target ? country(target.iso2, target.country) : "";
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-[min(600px,96vw)] overflow-y-auto">
        {target ? (
          <>
            <div className="flex flex-col gap-1">
              <SheetTitle>
                {t("Simulate {name}", {
                  name: `${countryFlag(target.iso2)} ${target.network && !target.network.includes(target.country) ? `${target.network}, ${place}` : (target.network ?? place)}`,
                })}
              </SheetTitle>
              <SheetDescription>
                {t("{name}. Change the reseller, network or amount to see the cost, price, profit and margin.", { name: target.forName })}
              </SheetDescription>
            </div>
            <PricingSimulator
              key={`${target.iso2}-${target.networkId}-${target.resellerId}`}
              stacked
              initial={{ resellerId: target.resellerId ?? "direct", iso2: target.iso2, networkId: target.networkId, sponsor: target.sponsor }}
            />
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------- send price list

/** Admin/staff: one reseller's price list (their prices only, grouped by country) as Excel or a watermarked PDF. */
export function SendPriceListDialog({ open, onOpenChange, initialResellerId }: { open: boolean; onOpenChange: (o: boolean) => void; initialResellerId: string | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">{open ? <SendForm initialResellerId={initialResellerId} onDone={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function SendForm({ initialResellerId, onDone }: { initialResellerId: string | null; onDone: () => void }) {
  const id = useId();
  const { me } = usePlatform();
  const resellers = useResource(() => peopleApi.listResellerOptions(), ["reseller-options"]);
  const [resellerId, setResellerId] = useState(initialResellerId ?? "");
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);
  const name = resellers.data?.find((r) => r.id === resellerId)?.name ?? "";
  const { t } = useI18n();

  const send = async (format: "xlsx" | "pdf") => {
    if (!me || !resellerId) return;
    setBusy(format);
    try {
      const list = await catalogueApi.getCurrentPriceList({ resellerId });
      const forName = list.priceFor?.kind === "reseller" ? list.priceFor.name : name;
      await exportPriceList({ format, list, rows: list.rows, audience: "reseller", forName, watermark: { fullName: me.fullName, username: me.username } });
      await logDownload("price_list", `${resellerId}:${format}`);
      toast.success(t("Price list for {name} downloaded", { name: forName }), { description: t(format === "pdf" ? "Watermarked PDF, ready to send." : "Excel file, ready to send.") });
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Send price list</DialogTitle>
        <DialogDescription>One reseller&apos;s prices, grouped by country with each country&apos;s price range and networks. No supplier cost, markup or profit. The PDF is watermarked.</DialogDescription>
      </DialogHeader>
      <Field id={`${id}-r`} label="Reseller">
        <Select value={resellerId} onValueChange={setResellerId}>
          <SelectTrigger id={`${id}-r`}>
            <SelectValue placeholder={t("Choose a reseller")} />
          </SelectTrigger>
          <SelectContent>
            {(resellers.data ?? []).map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
                {r.status !== "active" ? ` (${t("suspended")})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <DialogFooter>
        <Button variant="secondary" disabled={!resellerId || !!busy} onClick={() => send("xlsx")}>
          <SheetIcon strokeWidth={1.5} />
          {busy === "xlsx" ? t("Preparing…") : "Excel"}
        </Button>
        <Button disabled={!resellerId || !!busy} onClick={() => send("pdf")}>
          <FileDown strokeWidth={1.5} />
          {busy === "pdf" ? t("Preparing…") : "PDF"}
        </Button>
      </DialogFooter>
    </>
  );
}

// ------------------------------------------------------------- CSV import

/** Admin: import the supplier price list from a CSV, with a preview of what changes before applying. */
export function ImportPriceListDialog({ open, onOpenChange, defaultFile }: { open: boolean; onOpenChange: (o: boolean) => void; defaultFile: string | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">{open ? <ImportFlow defaultFile={defaultFile} onDone={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function ImportFlow({ defaultFile, onDone }: { defaultFile: string | null; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PriceListImportPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const { run, pending } = useAction();
  const { t, locale } = useI18n();

  const check = async () => {
    setLoading(true);
    try {
      setPreview(await catalogueApi.previewPriceListImport(file ? { name: file.name, text: await file.text() } : null));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  if (!preview)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Import price list (CSV)</DialogTitle>
          <DialogDescription>The price list exported from the supplier portal, as CSV. You&apos;ll see what changes (networks added or removed, prices up or down) before anything is applied.</DialogDescription>
        </DialogHeader>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex w-full flex-col items-center gap-2 rounded-card border border-dashed border-border-strong px-6 py-8 text-center transition-colors hover:border-primary hover:bg-surface-3/40 focus-visible:outline-2 focus-visible:outline-primary"
        >
          <FileUp className="size-6 text-fg-3" strokeWidth={1.5} />
          <span className="text-body font-medium">{file ? file.name : t("Choose a CSV file")}</span>
          <span className="text-small text-fg-3">
            {file
              ? t("{size} KB · choose another", { size: (file.size / 1024).toFixed(0) })
              : defaultFile
                ? t("Or continue without one to use the reference price list ({file}).", { file: defaultFile })
                : t("Columns: Country, ISO2, Operator, MCC-MNC, Data €/MB.")}
          </span>
        </button>
        <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label={t("Price list CSV file")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <DialogFooter>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button disabled={loading || (!file && !defaultFile)} onClick={check}>
            {t(loading ? "Checking…" : "Preview changes")}
          </Button>
        </DialogFooter>
      </>
    );

  const priceChanges = preview.up.length + preview.down.length;
  const other = preview.added.length + preview.removed.length + preview.nowPriced.length + preview.nowUnpriced.length;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Changes in {file}", { file: preview.fileName })}</DialogTitle>
        <DialogDescription>
          {t("{n} networks in the file.", { n: preview.networks.toLocaleString(locale) })}{" "}
          {t(priceChanges || other ? "Check the changes, then apply them as a new price list version from today." : "Nothing changes: every network and price matches the current price list.")}
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile icon={<ArrowUp className="size-4 text-danger" strokeWidth={2} />} label="Prices up" value={preview.up.length} />
        <Tile icon={<ArrowDown className="size-4 text-accent" strokeWidth={2} />} label="Prices down" value={preview.down.length} />
        <Tile icon={<Plus className="size-4 text-primary" strokeWidth={2} />} label="Networks added" value={preview.added.length + preview.nowPriced.length} />
        <Tile icon={<Minus className="size-4 text-fg-2" strokeWidth={2} />} label="Networks removed" value={preview.removed.length + preview.nowUnpriced.length} />
      </div>
      {priceChanges || other ? (
        <div className="mt-4 max-h-[38dvh] overflow-y-auto rounded-control border border-border">
          <ChangeList title="Prices up" lines={preview.up.map((c) => ({ n: c, detail: <PriceMove from={c.oldCostPerMb} to={c.costPerMb!} pct={c.deltaPercent} /> }))} />
          <ChangeList title="Prices down" lines={preview.down.map((c) => ({ n: c, detail: <PriceMove from={c.oldCostPerMb} to={c.costPerMb!} pct={c.deltaPercent} /> }))} />
          <ChangeList title="Networks added" lines={[...preview.added, ...preview.nowPriced].map((n) => ({ n, detail: n.costPerMb === null ? t("No price") : t("{price} per GB", { price: formatPerGb(n.costPerMb) }) }))} />
          <ChangeList title="Networks removed or now unavailable" lines={[...preview.removed, ...preview.nowUnpriced].map((n) => ({ n, detail: n.costPerMb === null ? t("Had no price") : t("was {price} per GB", { price: formatPerGb(n.costPerMb) }) }))} />
        </div>
      ) : null}
      <p className="mt-3 text-small text-fg-3">
        {t("{n} networks unchanged. Supplier prices change from today; usage on earlier days keeps the price of its day. Every price for resellers and direct sales follows through their markup and discount.", {
          n: preview.unchanged.toLocaleString(locale),
        })}
      </p>
      <DialogFooter>
        <Button variant="ghost" onClick={() => setPreview(null)}>
          Choose another file
        </Button>
        {priceChanges || other ? (
          <Button
            disabled={pending}
            onClick={async () => {
              const r = await run(() => catalogueApi.applyPriceListImport(preview.token), {
                success: (x) => (x.version ? t("Price list imported as version {n}", { n: x.version }) : t("No prices changed")),
                description: (x) =>
                  `${t(x.applied === 1 ? "{n} price changed." : "{n} prices changed.", { n: x.applied })}${x.skipped ? ` ${t(x.skipped === 1 ? "{n} added or removed network wasn't applied." : "{n} added or removed networks weren't applied.", { n: x.skipped })}` : ""}`,
              });
              if (r.ok) onDone();
            }}
          >
            Apply changes
          </Button>
        ) : (
          <Button onClick={onDone}>Done</Button>
        )}
      </DialogFooter>
    </>
  );
}

function Tile({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1 rounded-control border border-border bg-surface-2/50 px-3 py-2.5">
      <span className="flex items-center gap-1.5 text-small text-fg-2">
        {icon}
        {t(label)}
      </span>
      <span className={cn("text-section font-semibold tabular", !value && "text-fg-3")}>{value}</span>
    </div>
  );
}

function PriceMove({ from, to, pct }: { from: number; to: number; pct: number }) {
  const { locale } = useI18n();
  return (
    <span className="tabular">
      <span className="text-fg-3">{formatPerGb(from)}</span> → {formatPerGb(to)} <span className={pct > 0 ? "text-danger" : "text-accent"}>({pct > 0 ? "+" : "−"}{Math.abs(pct).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%)</span>
    </span>
  );
}

function ChangeList({ title, lines }: { title: string; lines: { n: ImportedNetwork; detail: ReactNode }[] }) {
  const { t, country } = useI18n();
  if (!lines.length) return null;
  return (
    <section>
      <h3 className="glass-pop sticky top-0 !rounded-none !border-x-0 !border-t-0 px-3 py-2 text-small font-medium text-fg-2">
        {t(title)} ({lines.length})
      </h3>
      <ul>
        {lines.map(({ n, detail }) => (
          <li key={`${n.iso2}-${n.operator}-${n.mccMnc}`} className="flex items-center justify-between gap-3 border-b border-border/60 px-3 py-2 text-body last:border-0">
            <span className="min-w-0 truncate">
              {countryFlag(n.iso2)} {country(n.iso2, n.country)} · {n.operator} <span className="font-mono text-small text-fg-3">{n.mccMnc}</span>
            </span>
            <span className="shrink-0 text-small">{detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
