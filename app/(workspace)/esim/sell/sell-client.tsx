"use client";

import { FitPage, FitScroll } from "@/components/platform/fit-page";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { ArrowLeft, ArrowRight, Calendar, Check, CircleSlash, Clock, Download, Mail, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmailQrDialog } from "@/components/platform/esim-dialogs";
import { EsimCard } from "@/components/platform/esim-card";
import { CopyButton, PriceRangeText } from "@/components/platform/fields";
import { GlassCard } from "@/components/platform/glass-card";
import { PageHeader } from "@/components/platform/primitives";
import { usePlatform } from "@/contexts/platform-context";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { errorMessage, ApiError } from "@/lib/api/errors";
import { esimsApi, type SimulatedOutcome } from "@/lib/api/esims";
import { operationsApi } from "@/lib/api/operations";
import { formatDateTime } from "@/lib/platform/dates";
import { formatMoney, toNumber } from "@/lib/platform/money";
import type { ActivationInput, CatalogueItem, Customer, SellResult } from "@/lib/platform/types";
import { formatPlanData } from "@/lib/platform/units";
import { totalCommitment } from "@/lib/platform/template-form";
import { cn } from "@/lib/utils";
import { CustomerPicker } from "@/components/platform/esim-sections";
import { PackageStep, perGbRangeText, type Destination } from "@/components/platform/sell-package-step";
import { esimDisplayName } from "@/lib/platform/esim-rules";
import { useI18n } from "@/lib/i18n";
import { CreditBanner } from "@/components/platform/credit-banner";
import { creditTone, daysLeftText } from "@/lib/platform/credit";

const STEPS = ["Package", "Customer", "Activation", "Confirm"] as const;

/** A country's English name from its ISO code (for a destination passed in the URL). */
function regionName(iso2: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(iso2.toUpperCase()) ?? iso2;
  } catch {
    return iso2;
  }
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Sell eSIM / Assign package (spec 8.5): one stepper for both; `?esim=<id>` assigns a package to that eSIM. */
export function SellClient() {
  const params = useSearchParams();
  const esimId = params.get("esim");
  const country = params.get("country");
  const { isDemo } = usePlatform();
  const { isTenant } = usePermission();
  const { t } = useI18n();
  const esim = useResource(() => esimsApi.getEsim(esimId!), [esimId], !!esimId);
  const addPlan = !!esimId;

  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState<CatalogueItem | null>(null);
  // destination first; `?country=` (e.g. from Coverage) starts with it chosen
  const [destination, setDestination] = useState<Destination | null>(() => (country ? { iso2: country, name: regionName(country) } : null));
  const wallet = useResource(() => esimsApi.getSellWallet(), ["sell-wallet"]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  // `?customer=<id>` (from a customer's page) starts with that customer chosen
  const presetId = params.get("customer");
  const preset = useResource(() => operationsApi.getCustomer(presetId!), [presetId], !!presetId);
  const [presetApplied, setPresetApplied] = useState(false);
  if (!presetApplied && preset.data) {
    setPresetApplied(true);
    setCustomer(preset.data);
  }
  const [activation, setActivation] = useState<ActivationInput>({ mode: "first_use" });
  const [retail, setRetail] = useState("");
  const [simulate, setSimulate] = useState<SimulatedOutcome>("normal");
  const [result, setResult] = useState<SellResult | null>(null);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  // one idempotency key per attempt; a retry of the same attempt reuses it
  const [firstKey] = useState(newKey);
  const key = useRef<string>(firstKey);

  // Assign package: the Customer step starts with the eSIM's current customer (keep, change or clear)
  const [esimCustomerApplied, setEsimCustomerApplied] = useState(false);
  if (addPlan && !esimCustomerApplied && esim.data) {
    setEsimCustomerApplied(true);
    const d = esim.data;
    if (d.customerId) setCustomer({ id: d.customerId, name: d.customerName ?? "", email: d.customerEmail ?? "", phone: "", resellerId: d.resellerId, resellerName: d.resellerName, esimCount: 0, createdAt: "" });
  }
  const steps = STEPS;
  const at = steps[step]!;
  const go = (n: number) => {
    setStep(n);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submit = async () => {
    if (!plan) return;
    setSending(true);
    setRefusal(null);
    const input = { planId: plan.planId, resellerPlanId: plan.resellerPlanId, customerId: customer?.id ?? null, activation, retailAmount: retail ? retail : null };
    try {
      const r = addPlan ? await esimsApi.addPlanToEsim(esimId!, input, key.current, simulate) : await esimsApi.createEsimOrder(input, key.current, simulate);
      setResult(r);
      key.current = newKey();
    } catch (e) {
      setRefusal(errorMessage(e));
      if (e instanceof ApiError && e.status >= 500) toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  if (result) return <SellResultView result={result} addPlan={addPlan} esimId={esimId} onAgain={() => { setResult(null); setPlan(null); setCustomer(null); setActivation({ mode: "first_use" }); setRetail(""); setSimulate("normal"); go(0); }} />;

  return (
    <FitPage>
      <PageHeader
        title={addPlan ? "Assign package" : "Sell eSIM"}
        description={
          addPlan
            ? esim.data
              ? t("Assigning a package to {name} (ICCID {iccid}).", { name: esimDisplayName(esim.data), iccid: esim.data.iccid })
              : "Assigning a package to an eSIM."
            : "Sell an eSIM to your customer."
        }
        actions={
          <span className="flex items-center gap-2 text-body" data-testid="sell-wallet">
            {wallet.data?.direct ? <span className="inline-flex h-6 items-center rounded-full border border-border px-2.5 text-small font-medium text-fg-2">{t("Direct sale")}</span> : null}
            <span className="text-fg-2">{t("Credit:")}</span>
            {wallet.data ? (
              <span className={cn("font-semibold tabular", creditTone(wallet.data.creditStatus))}>
                {formatMoney(wallet.data.credit)}
                <span className="font-normal text-fg-2"> · {daysLeftText(wallet.data.daysLeft, wallet.data.creditStatus)}</span>
              </span>
            ) : (
              <Skeleton className="h-5 w-20" />
            )}
          </span>
        }
      />
      {wallet.data && wallet.data.creditStatus !== "ok" ? (
        <CreditBanner status={wallet.data.creditStatus} credit={wallet.data.credit} daysLeft={wallet.data.daysLeft} outstanding={wallet.data.outstanding} house={wallet.data.direct} topupHref={wallet.data.direct ? "/esim/wallets/w-house" : "/esim/wallet?request=1"} />
      ) : null}
      <Stepper steps={steps as unknown as string[]} current={step} onJump={(i) => i < step && go(i)} />

      {at === "Package" ? (
        <PackageStep
          sponsor={addPlan ? (esim.data?.sponsor ?? null) : null}
          destination={destination}
          onDestination={setDestination}
          selected={plan}
          onSelect={setPlan}
          onContinue={() => go(step + 1)}
          stopped={!!wallet.data?.stopped}
        />
      ) : (
<FitScroll>
      {at === "Customer" ? (
        <CustomerStep
          value={customer}
          onChange={setCustomer}
          onBack={() => go(step - 1)}
          onNext={() => go(step + 1)}
          esim={addPlan && esim.data ? { resellerId: esim.data.resellerId, customerId: esim.data.customerId, customerName: esim.data.customerName } : null}
          scoped={addPlan && isTenant}
        />
      ) : at === "Activation" ? (
        <ActivationStep value={activation} onChange={setActivation} onBack={() => go(step - 1)} onNext={() => go(step + 1)} />
      ) : plan ? (
        <ConfirmStep
          plan={plan}
          customer={customer}
          activation={activation}
          setActivation={setActivation}
          addPlan={addPlan}
          retail={retail}
          setRetail={setRetail}
          demo={isDemo}
          simulate={simulate}
          setSimulate={setSimulate}
          sending={sending}
          refusal={refusal}
          onBack={() => go(step - 1)}
          onSubmit={submit}
          destination={destination}
        />
      ) : null}
      </FitScroll>
      )}
    </FitPage>
  );
}

function Stepper({ steps, current, onJump }: { steps: string[]; current: number; onJump: (i: number) => void }) {
  const { t } = useI18n();
  return (
    <ol className="glass-card relative flex items-center gap-2 overflow-x-auto !rounded-full p-1.5" aria-label={t("Steps")}>
      {steps.map((s, i) => (
        <li key={s} className="flex flex-1 items-center">
          <button
            onClick={() => onJump(i)}
            disabled={i >= current}
            aria-current={i === current ? "step" : undefined}
            className={cn(
              "flex h-9 w-full items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-small font-medium transition-colors duration-500",
              i === current ? "bg-surface-3 text-fg shadow-[inset_0_1px_0_var(--highlight),0_0_0_1px_var(--border-strong)]" : i < current ? "text-fg-2 hover:text-fg" : "text-fg-3",
            )}
          >
            <span className={cn("grid size-5 place-items-center rounded-full text-[11px] tabular", i < current ? "bg-accent text-[#04110c]" : i === current ? "bg-primary-solid text-on-solid" : "border border-border-strong")}>
              {i < current ? <Check className="size-3" strokeWidth={2.5} /> : i + 1}
            </span>
            {t(s)}
          </button>
        </li>
      ))}
    </ol>
  );
}

function CustomerStep({
  value,
  onChange,
  onBack,
  onNext,
  esim,
  scoped,
}: {
  value: Customer | null;
  onChange: (c: Customer | null) => void;
  onBack: () => void;
  onNext: () => void;
  /** Assign package: the eSIM's owner and current customer. */
  esim: { resellerId: string | null; customerId: string | null; customerName: string | null } | null;
  scoped: boolean;
}) {
  const changed = esim && (value?.id ?? null) !== esim.customerId;
  const { t } = useI18n();
  return (
    <GlassCard className="flex flex-col gap-5">
      <div>
        <h2 className="text-section font-semibold">{t("Customer (optional)")}</h2>
        <p className="text-body text-fg-2">
          {esim
            ? esim.customerId
              ? t("This eSIM belongs to {name}. Keep them, choose another customer, or none.", { name: esim.customerName ?? "" })
              : t("This eSIM has no customer yet. Link one to find it later and email them the QR code.")
            : t("Link the eSIM to a customer to find it later and email them the QR code.")}
        </p>
      </div>
      <CustomerPicker value={value} onChange={onChange} resellerId={esim?.resellerId ?? null} scoped={scoped} />
      {changed ? (
        <p className="text-small text-fg-2" data-testid="customer-change-note">
          {value ? t("The eSIM's customer changes to {name} when the package is assigned.", { name: value.name }) : t("The eSIM's customer is removed when the package is assigned.")}
        </p>
      ) : null}
      <StepNav onBack={onBack} onNext={onNext} nextLabel={value ? t("Continue with {name}", { name: value.name }) : "Continue without a customer"} />
    </GlassCard>
  );
}

function ActivationStep({ value, onChange, onBack, onNext }: { value: ActivationInput; onChange: (a: ActivationInput) => void; onBack: () => void; onNext: () => void }) {
  // a set date can be up to a year ahead (backend A-ACT); fixed when the step opens
  const [{ min, max }] = useState(() => {
    const now = Date.now();
    return { min: new Date(now + 3600000).toISOString().slice(0, 16), max: new Date(now + 365 * 86400000).toISOString().slice(0, 16) };
  });
  const { t } = useI18n();
  const options = [
    { mode: "first_use" as const, icon: Sparkles, title: "On first use", text: "The package starts when the phone first connects abroad. Best for travel." },
    { mode: "now" as const, icon: Zap, title: "Activate now", text: "The package starts at once; its validity counts from now." },
    { mode: "date" as const, icon: Calendar, title: "On a set date", text: "The package starts at a chosen time, up to a year ahead." },
  ];
  return (
    <GlassCard className="flex flex-col gap-5">
      <h2 className="text-section font-semibold">{t("Activation")}</h2>
      <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label={t("Activation")}>
        {options.map((o) => (
          <button
            key={o.mode}
            role="radio"
            aria-checked={value.mode === o.mode}
            onClick={() => onChange(o.mode === "date" ? { mode: "date", start: value.start ?? min } : { mode: o.mode })}
            className={cn("flex flex-col gap-2 rounded-card border p-4 text-left transition-colors", value.mode === o.mode ? "border-primary bg-surface-3 shadow-[0_0_0_3px_var(--primary-glow)]" : "border-border hover:bg-surface-3/50")}
          >
            <o.icon className="size-5 text-primary" strokeWidth={1.5} />
            <span className="text-body font-semibold">
              {t(o.title)}
              {o.mode === "first_use" ? <span className="ml-2 text-small font-normal text-fg-3">{t("Default")}</span> : null}
            </span>
            <span className="text-small text-fg-2">{t(o.text)}</span>
          </button>
        ))}
      </div>
      {value.mode === "date" ? (
        <Field id="activation-date" label="Start" hint="Your time zone (Asia/Colombo).">
          <Input id="activation-date" type="datetime-local" min={min} max={max} value={(value.start ?? min).slice(0, 16)} onChange={(e) => onChange({ mode: "date", start: e.target.value })} className="sm:w-72" />
        </Field>
      ) : null}
      <StepNav onBack={onBack} onNext={onNext} nextLabel="Review" />
    </GlassCard>
  );
}

function ConfirmStep({
  plan,
  customer,
  activation,
  addPlan,
  retail,
  setRetail,
  demo,
  simulate,
  setSimulate,
  sending,
  refusal,
  onBack,
  onSubmit,
  destination,
}: {
  destination: Destination | null;
  plan: CatalogueItem;
  customer: Customer | null;
  activation: ActivationInput;
  setActivation: (a: ActivationInput) => void;
  addPlan: boolean;
  retail: string;
  setRetail: (v: string) => void;
  demo: boolean;
  simulate: SimulatedOutcome;
  setSimulate: (s: SimulatedOutcome) => void;
  sending: boolean;
  refusal: string | null;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const { data: ctx } = useResource(() => esimsApi.getSellContext(plan.planId), [plan.planId]);
  // selling is blocked while the credit is at or below the stop threshold
  const stopped = !!ctx?.stopped;
  const refused = stopped || !!ctx?.dailyLimitReached;
  const { t, name, country } = useI18n();
  const where = destination ? country(destination.iso2, destination.name) : null;
  const activationLabel = activation.mode === "first_use" ? t("On first use") : activation.mode === "now" ? t("Activate now") : activation.start ? t("On {date}", { date: formatDateTime(new Date(activation.start).toISOString()) }) : t("On a set date");
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <GlassCard className="flex flex-col gap-5">
        <h2 className="text-section font-semibold">{t("Review")}</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Row label="Package template">
            {name(plan.name)} · {formatPlanData(plan.dataBytes)} · {t("{n} days", { n: plan.validityDays })}
          </Row>
          <Row label="Works in">{t("{n} countries ({zone}, {sponsor})", { n: plan.countries.length, zone: plan.zoneName, sponsor: plan.sponsor })}</Row>
          <Row label="Total commitment">
            <span data-testid="commitment">{totalCommitment(plan.recurring, plan.dataBytes, plan.validityDays)}</span>
            {plan.recurring ? <span className="block text-small text-fg-3">{t("Each renewal starts by itself while you have credit. You can stop future renewals on the eSIM.")}</span> : null}
          </Row>
          <Row label="Customer">{customer?.name ?? <span className="text-fg-3">{t("None")}</span>}</Row>
          <Row label="Activation">{activationLabel}</Row>
          <Row label={where ? t("Expected cost in {country}", { country: where }) : "Expected cost"}>
            {plan.expected ? (
              <span data-testid="confirm-expected">
                <span className="tabular">~{formatMoney(plan.expected.cost)}</span>
                <span className="block text-small text-fg-3">{perGbRangeText(plan.expected.perGb, where)}</span>
              </span>
            ) : (
              <span className="text-fg-3">{where ? t("No price in {country}", { country: where }) : t("No price yet")}</span>
            )}
          </Row>
          <Row label="Price per GB, all networks">
            <PriceRangeText perGb={plan.perGb} />
          </Row>
        </dl>
        <p className="text-small text-fg-3">{t("You pay per MB actually used, at the price of the network the phone is on, from your credit. Nothing is set aside up front; when the credit runs out, all your eSIMs stop until a top-up.")}</p>
        {ctx?.direct ? (
          <Field id="retail" label="Amount paid by the customer (optional)" hint="Recorded with the direct sale; it doesn't change any charge.">
            <Input id="retail" inputMode="decimal" value={retail} onChange={(e) => setRetail(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 25.00" className="sm:w-48" />
          </Field>
        ) : null}
        {demo ? (
          <div className="rounded-control border border-dashed border-border-strong p-3">
            <Field id="simulate" label="Simulate the supplier's answer (demo only)">
              <Select value={simulate} onValueChange={(v) => setSimulate(v as SimulatedOutcome)}>
                <SelectTrigger id="simulate" className="sm:w-72">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="normal">Normal answer</SelectItem>
                  <SelectItem value="needs_check">No answer (being verified)</SelectItem>
                  <SelectItem value="failed">Rejected (failed)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
        ) : null}
        <StepNav onBack={onBack} />
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 self-start">
        <h2 className="text-section font-semibold">{t(ctx?.walletName ?? "Wallet")}</h2>
        {!ctx ? (
          <Skeleton className="h-32" />
        ) : (
          <>
            <dl className="flex flex-col gap-2 text-body">
              <Money label="Credit" value={ctx.credit} strong />
              <div className="flex items-center justify-between text-small text-fg-2">
                <span>{daysLeftText(ctx.daysLeft, ctx.stopped ? "stopped" : undefined)}</span>
              </div>
              <div className="my-1 h-px bg-border" />
              <Money label={plan.recurring ? "Expected cost of the first package" : "Expected cost"} value={ctx.expectedCost} />
            </dl>
            {stopped ? (
              <Notice tone="danger" icon={CircleSlash}>
                <span data-testid="sell-blocked">
                  {ctx.direct
                    ? t("The house wallet is out of credit. Direct sales are blocked until an admin adds credit.")
                    : toNumber(ctx.outstanding) > 0
                      ? t("Your credit has run out and {amount} is outstanding. New sales and packages are blocked until a top-up is approved.", { amount: formatMoney(ctx.outstanding) })
                      : t("Your credit has run out. New sales and packages are blocked until a top-up is approved.")}
                </span>{" "}
                <Link href={ctx.direct ? "/esim/wallets/w-house" : "/esim/wallet?request=1"} className="font-medium text-primary underline-offset-4 hover:underline">
                  {t(ctx.direct ? "Add credit" : "Request top-up")}
                </Link>
              </Notice>
            ) : ctx.dailyLimitReached ? (
              <Notice tone="danger" icon={Clock}>
                {t("Today's sale limit is reached. Try again tomorrow.")}
              </Notice>
            ) : (
              <Notice tone="positive" icon={ShieldCheck}>
                {t("Usage is taken from your credit as it's reported.")}
              </Notice>
            )}
            {refusal ? (
              <Notice tone="danger" icon={CircleSlash}>
                {refusal}
              </Notice>
            ) : null}
            <Button size="lg" disabled={refused || sending} onClick={onSubmit}>
              {t(sending ? "Sending…" : addPlan ? "Assign package" : "Sell eSIM")}
            </Button>
          </>
        )}
      </GlassCard>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div>
      <dt className="text-small text-fg-3">{t(label)}</dt>
      <dd className="text-body">{children}</dd>
    </div>
  );
}

function Money({ label, value, negative, strong }: { label: string; value: string; negative?: boolean; strong?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between">
      <dt className="text-fg-2">{t(label)}</dt>
      <dd className={cn("tabular", strong && "text-section font-semibold")}>
        {negative ? "−" : ""}
        {formatMoney(value)}
      </dd>
    </div>
  );
}

function Notice({ tone, icon: Icon, children }: { tone: "danger" | "warning" | "positive"; icon: typeof Check; children: React.ReactNode }) {
  const c = tone === "danger" ? "var(--danger)" : tone === "warning" ? "var(--warning)" : "var(--accent)";
  return (
    <div className="flex items-start gap-2.5 rounded-control border px-3 py-2.5 text-small" style={{ borderColor: `color-mix(in oklab, ${c} 40%, transparent)`, background: `color-mix(in oklab, ${c} 8%, transparent)` }} role={tone === "danger" ? "alert" : "status"}>
      <Icon className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} style={{ color: c }} />
      <div>{children}</div>
    </div>
  );
}

function StepNav({ onBack, onNext, nextLabel }: { onBack: () => void; onNext?: () => void; nextLabel?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
      <Button variant="ghost" onClick={onBack}>
        <ArrowLeft strokeWidth={1.5} />
        Back
      </Button>
      {onNext ? (
        <Button onClick={onNext} arrow>
          {nextLabel ?? "Continue"}
        </Button>
      ) : null}
    </div>
  );
}

function SellResultView({ result, addPlan, esimId, onAgain }: { result: SellResult; addPlan: boolean; esimId: string | null; onAgain: () => void }) {
  const [emailQr, setEmailQr] = useState(false);
  const qr = useRef<HTMLDivElement>(null);
  const reveal = useMemo(() => "animate-rise", []);
  const { t, name } = useI18n();
  if (result.outcome === "needs_check")
    return (
      <ResultFrame icon={Clock} tone="warning" title={t("Being verified")} text={t("The supplier didn't answer in time. Don't sell again: we're checking with the supplier, and the order updates once it's confirmed.")}>
        <Button asChild>
          <Link href={`/esim/orders/${result.orderId}`}>{t("Open the order")}</Link>
        </Button>
      </ResultFrame>
    );
  if (result.outcome === "failed")
    return (
      <ResultFrame
        icon={CircleSlash}
        tone="danger"
        title={t("The sale failed")}
        text={t("{reason}. Nothing was charged.", { reason: t(`${result.reason.split(".")[0]}.`).replace(/\.$/, "") })}
      >
        <Button onClick={onAgain}>Try again</Button>
      </ResultFrame>
    );
  return (
    <div className={cn("grid gap-6 lg:grid-cols-[minmax(0,440px)_1fr] lg:items-start", reveal)}>
      <div className="mx-auto w-full max-w-[440px] lg:sticky lg:top-6 lg:pt-6">
        <EsimCard iccid={result.iccid} planName={name(result.planName)} lpa={result.lpa} usedBytes={0} limitBytes={result.limitBytes} statusLabel={t("Ready to install")} />
      </div>
      <GlassCard className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-full bg-[color-mix(in_oklab,var(--accent)_16%,transparent)] text-accent">
            <Check className="size-5" strokeWidth={2} />
          </span>
          <div>
            <h1 className="text-title font-semibold">{t(addPlan ? "Package assigned" : "eSIM sold")}</h1>
            <p className="text-body text-fg-2">{name(result.planName)}</p>
          </div>
        </div>
        <dl className="flex flex-col gap-3">
          {(
            [
              ["ICCID", result.iccid],
              ["Activation code", result.activationCode],
              ["SM-DP+ address", result.smdpAddress],
              ["LPA string", result.lpa],
            ] as const
          ).map(([l, v]) => (
            <div key={l}>
              <dt className="text-small text-fg-3">{t(l)}</dt>
              <dd className="flex items-center gap-1 font-mono text-small">
                <span className="break-all">{v}</span>
                <CopyButton value={v} label={t("Copy {what}", { what: t(l) })} />
              </dd>
            </div>
          ))}
        </dl>
        <div ref={qr} className="hidden" aria-hidden="true">
          <QRCodeCanvas value={result.lpa} size={512} marginSize={4} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              const c = qr.current?.querySelector("canvas");
              if (!c) return;
              const a = document.createElement("a");
              a.href = c.toDataURL("image/png");
              a.download = `esim-${result.iccid}.png`;
              a.click();
              toast.success(t("QR code downloaded"));
            }}
          >
            <Download strokeWidth={1.5} />
            Download QR code
          </Button>
          <Button variant="secondary" onClick={() => setEmailQr(true)}>
            <Mail strokeWidth={1.5} />
            Email QR code
          </Button>
          <Button asChild>
            <Link href={`/esim/esims/${result.esimId}`}>
              {t("Open the eSIM")}
              <ArrowRight strokeWidth={1.5} />
            </Link>
          </Button>
        </div>
        {!addPlan ? (
          <Button variant="link" className="self-start px-0" onClick={onAgain}>
            Sell another eSIM
          </Button>
        ) : esimId ? null : null}
      </GlassCard>
      <EmailQrDialog esimId={result.esimId} open={emailQr} onOpenChange={setEmailQr} defaultEmail={null} />
    </div>
  );
}

function ResultFrame({ icon: Icon, tone, title, text, children }: { icon: typeof Check; tone: "warning" | "danger"; title: string; text: string; children: React.ReactNode }) {
  const c = tone === "danger" ? "var(--danger)" : "var(--warning)";
  return (
    <GlassCard className="mx-auto flex max-w-xl flex-col items-center gap-4 py-12 text-center">
      <span className="grid size-14 place-items-center rounded-full" style={{ background: `color-mix(in oklab, ${c} 14%, transparent)`, color: c }}>
        <Icon className="size-7" strokeWidth={1.5} />
      </span>
      <h1 className="text-title font-semibold">{title}</h1>
      <p className="max-w-md text-body text-fg-2">{text}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>
    </GlassCard>
  );
}
