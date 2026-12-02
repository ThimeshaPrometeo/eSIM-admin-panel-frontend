"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { FitPage, FitScroll } from "@/components/platform/fit-page";
import { GlassCard } from "@/components/platform/glass-card";
import { PageHeader } from "@/components/platform/primitives";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { financeApi } from "@/lib/api/finance";
import { useI18n } from "@/lib/i18n";
import type { TenantSettings } from "@/lib/platform/types";

/** Low and Critical are edited with the rest of the credit notifications (Reseller management › Credit alerts). */
type Editable = Omit<TenantSettings, "timeZone" | "currency" | "mfaRequired" | "creditLowPercent" | "creditCriticalPercent">;
const DOCS: { key: keyof TenantSettings["watermark"]; label: string }[] = [
  { key: "statement", label: "Monthly statements" },
  { key: "receipt", label: "Top-up receipts" },
  { key: "invoice", label: "Direct-sale invoices" },
  { key: "usage_report", label: "Usage reports" },
  { key: "price_list", label: "Price lists" },
];

/** Settings (spec 8.26): pricing, billing, stock, documents; admin edits, staff view. */
export function SettingsClient() {
  const { me } = usePermission();
  const admin = me?.role === "admin";
  const { data } = useResource(() => financeApi.getSettings(), ["settings"]);
  return (
    <FitPage>
      <PageHeader title="Settings" description={admin ? "How prices, credit, alerts and documents work for everyone." : "How prices, credit, alerts and documents work. Only an administrator can change them."} />
      <FitScroll>{!data ? <Skeleton className="h-96" /> : <SettingsForm initial={data} readOnly={!admin} />}</FitScroll>
    </FitPage>
  );
}

function SettingsForm({ initial, readOnly }: { initial: TenantSettings; readOnly: boolean }) {
  const { t } = useI18n();
  const [v, setV] = useState<Editable>(() => pick(initial));
  const { run, pending } = useAction();
  const dirty = JSON.stringify(pick(v)) !== JSON.stringify(pick(initial));
  const num = (k: keyof Editable) => (x: string) => setV((s) => ({ ...s, [k]: x === "" ? 0 : Number(x) }));

  return (
    <div className="flex flex-col gap-4 pb-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Pricing" description="Reseller price per MB = Yesim €/MB × (1 + markup) × (1 − discount).">
          <NumberField label="Default markup for new resellers" suffix="%" value={v.defaultMarkupPercent} onChange={num("defaultMarkupPercent")} readOnly={readOnly} hint="Each reseller's own markup is set on their page." />
          <NumberField label="Retail markup for direct sales" suffix="%" value={v.retailMarkupPercent} onChange={num("retailMarkupPercent")} readOnly={readOnly} hint="The price direct customers pay over Yesim cost." />
          <NumberField label="Price spread warning" suffix="×" value={v.spreadWarningRatio} onChange={num("spreadWarningRatio")} readOnly={readOnly} hint="Warn on a package template when its dearest network costs this many times its cheapest." />
          <ChoiceField
            label="Price list updates"
            hint="Import the CSV from the supplier portal when the API can't read the price list."
            value={v.priceListUpdateMethod}
            onChange={(x) => setV((s) => ({ ...s, priceListUpdateMethod: x }))}
            readOnly={readOnly}
            options={[
              { value: "sync", label: "Sync from Yesim" },
              { value: "csv_import", label: "Import CSV" },
            ]}
          />
          <ChoiceField
            label="Package templates are created"
            hint="Through the supplier API, or by hand in the OCS portal (Prepaid package management): the wizard then shows the values to copy, and Sync from OCS brings the template in."
            value={v.templateWriteMethod}
            onChange={(x) => setV((s) => ({ ...s, templateWriteMethod: x }))}
            readOnly={readOnly}
            options={[
              { value: "api", label: "Through the API" },
              { value: "ocs_portal", label: "In the OCS portal" },
            ]}
          />
        </Section>
        <Section title="Credit" description="Each wallet is prepaid credit. At the stop threshold all of its eSIMs stop and new sales are blocked until a top-up; the house wallet (direct sales) follows the same rule. Alerts go to the reseller (in the app and by email) and to the admins you choose.">
          <NumberField label="Stop eSIMs at credit of" prefix="€" value={v.creditStopThreshold} onChange={num("creditStopThreshold")} readOnly={readOnly} />
          <p className="text-small text-fg-2">
            {t("Low and Critical (a share of the last top-up, an amount or days left), who is told and how: ")}
            <Link href="/esim/resellers?tab=credit&view=settings" className="text-primary hover:underline">
              {t("Credit alerts › Notification settings")}
            </Link>
          </p>
        </Section>
        <Section title="Stock" description="Free eSIMs in the supplier pool.">
          <NumberField label="Low stock warning below" suffix="eSIMs" value={v.lowStockThreshold} onChange={num("lowStockThreshold")} readOnly={readOnly} />
        </Section>
        <Section title="Dashboard" description="Runway: how long the Yesim balance and the free eSIMs last at the current pace (average of the last 7 days); amber below the warning, red below the critical number.">
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Yesim balance: warning below" suffix="days" value={v.supplierRunwayWarnDays} onChange={num("supplierRunwayWarnDays")} readOnly={readOnly} />
            <NumberField label="Critical below" suffix="days" value={v.supplierRunwayCriticalDays} onChange={num("supplierRunwayCriticalDays")} readOnly={readOnly} />
            <NumberField label="Free eSIMs: warning below" suffix="days" value={v.stockRunwayWarnDays} onChange={num("stockRunwayWarnDays")} readOnly={readOnly} />
            <NumberField label="Critical below" suffix="days" value={v.stockRunwayCriticalDays} onChange={num("stockRunwayCriticalDays")} readOnly={readOnly} />
          </div>
          <NumberField
            label="Unusual usage above"
            suffix="× median"
            value={v.unusualUsageMultiple}
            onChange={num("unusualUsageMultiple")}
            readOnly={readOnly}
            hint="Top eSIMs marks an eSIM “Unusual” when it used more than this many times the median of eSIMs on the same template in the period (1.5 to 20)."
          />
        </Section>
        <Section title="Company" description="Fixed for this workspace.">
          <ReadOnly label="Currency" value="EUR" />
          <ReadOnly label="Time zone" value={initial.timeZone} hint="Dates everywhere are shown in this time zone." />
        </Section>
        <Section title="Documents" description="Every PDF carries “Downloaded by <name> (<username>) · <date and time>” unless switched off here. Downloads are always recorded in the audit log.">
          <div className="flex flex-col divide-y divide-border">
            {DOCS.map((d) => (
              <label key={d.key} className="flex items-center justify-between py-2.5 text-body">
                {d.label}
                <Switch
                  checked={v.watermark[d.key]}
                  disabled={readOnly}
                  onCheckedChange={(on) => setV((s) => ({ ...s, watermark: { ...s.watermark, [d.key]: on } }))}
                  aria-label={`Watermark on ${d.label.toLowerCase()}`}
                />
              </label>
            ))}
          </div>
          <TextField label="Tax wording on documents" value={v.taxWording} onChange={(x) => setV((s) => ({ ...s, taxWording: x }))} readOnly={readOnly} />
        </Section>
        <Section title="Security" description="Applies to every account.">
          <p className="flex items-start gap-2 text-body">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.5} />
            Two-factor authentication is required for all accounts (authenticator app or a passkey). After 10 failed sign-ins an account locks for 15 minutes.
          </p>
        </Section>
      </div>
      {!readOnly ? (
        <div className="glass-bar sticky bottom-0 -mx-1 flex items-center justify-end gap-2 rounded-card border border-border px-4 py-3">
          <span className="mr-auto text-small text-fg-3">{dirty ? "Unsaved changes" : "All changes saved"}</span>
          <Button variant="ghost" disabled={!dirty || pending} onClick={() => setV(pick(initial))}>
            Discard
          </Button>
          <Button disabled={!dirty || pending} onClick={() => run(() => financeApi.updateSettings(pick(v)), { success: "Settings saved" })}>
            Save settings
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function pick(s: Editable | TenantSettings): Editable {
  return {
    defaultMarkupPercent: s.defaultMarkupPercent,
    retailMarkupPercent: s.retailMarkupPercent,
    spreadWarningRatio: s.spreadWarningRatio,
    creditStopThreshold: s.creditStopThreshold,
    lowStockThreshold: s.lowStockThreshold,
    supplierRunwayWarnDays: s.supplierRunwayWarnDays,
    supplierRunwayCriticalDays: s.supplierRunwayCriticalDays,
    stockRunwayWarnDays: s.stockRunwayWarnDays,
    stockRunwayCriticalDays: s.stockRunwayCriticalDays,
    unusualUsageMultiple: s.unusualUsageMultiple,
    watermark: { ...s.watermark },
    taxWording: s.taxWording,
    priceListUpdateMethod: s.priceListUpdateMethod,
    templateWriteMethod: s.templateWriteMethod,
  };
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <GlassCard className="flex flex-col gap-4">
      <div>
        <h2 className="text-section font-semibold">{title}</h2>
        <p className="text-small text-fg-2">{description}</p>
      </div>
      {children}
    </GlassCard>
  );
}

function NumberField({ label, value, onChange, readOnly, hint, prefix, suffix }: { label: string; value: number; onChange: (v: string) => void; readOnly: boolean; hint?: string; prefix?: string; suffix?: string }) {
  const id = useId();
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[1fr_180px]">
      <label htmlFor={id} className="text-body">
        {label}
        {hint ? <span className="block text-small text-fg-3">{hint}</span> : null}
      </label>
      <span className="relative">
        {prefix ? <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3">{prefix}</span> : null}
        <Input id={id} inputMode="decimal" value={String(value)} readOnly={readOnly} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))} className={`${prefix ? "pl-7" : ""} ${suffix ? "pr-14" : ""} text-right tabular`} />
        {suffix ? <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-small text-fg-3">{suffix}</span> : null}
      </span>
    </div>
  );
}

function ChoiceField<V extends string>({ label, hint, value, onChange, readOnly, options }: { label: string; hint?: string; value: V; onChange: (v: V) => void; readOnly: boolean; options: { value: V; label: string }[] }) {
  const id = useId();
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[1fr_180px]">
      <label htmlFor={id} className="text-body">
        {label}
        {hint ? <span className="block text-small text-fg-3">{hint}</span> : null}
      </label>
      <Select value={value} onValueChange={(x) => onChange(x as V)} disabled={readOnly}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function TextField({ label, value, onChange, readOnly }: { label: string; value: string; onChange: (v: string) => void; readOnly: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-medium text-fg-2">
        {label}
      </label>
      <Textarea id={id} value={value} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function ReadOnly({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 text-body">
      <span>
        {label}
        {hint ? <span className="block text-small text-fg-3">{hint}</span> : null}
      </span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
