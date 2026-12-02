"use client";

import { useId, type ReactNode } from "react";
import { ChevronDown, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_RULES, NOTIFY_LEVELS, type ChannelSet, type Criterion, type LevelRule, type LevelRules, type NotifyLevel, type RecipientSet } from "@/lib/platform/credit-notifications";
import { formatMoney } from "@/lib/platform/money";
import type { StaffRecipient } from "@/lib/platform/types";
import { cn } from "@/lib/utils";

export const LEVEL_LABEL: Record<NotifyLevel, string> = { low: "Low", critical: "Critical", stopped: "Stopped", resumed: "Resumed" };

/** A compact segmented switch for a second level of views inside a tab. */
export function ViewSwitch<V extends string>({ value, onChange, options, label, className }: { value: V; onChange: (v: V) => void; options: readonly (readonly [V, string])[]; label: string; className?: string }) {
  const { t } = useI18n();
  return (
    <div role="tablist" aria-label={t(label)} className={cn("inline-flex h-9 shrink-0 items-center gap-0.5 self-start rounded-full border border-border p-0.5", className)}>
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "h-8 whitespace-nowrap rounded-full px-3.5 text-small font-medium transition-colors duration-[180ms] focus-visible:outline-2 focus-visible:outline-primary",
            value === v ? "bg-surface-3 text-fg shadow-[inset_0_1px_0_var(--highlight)]" : "text-fg-2 hover:text-fg",
          )}
        >
          {t(l)}
        </button>
      ))}
    </div>
  );
}

/** A card section heading with an optional line under it and actions on the right. */
export function CardHeading({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-section font-semibold">{t(title)}</h2>
        {description ? <p className="text-small text-fg-2">{typeof description === "string" ? t(description) : description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const CRITERIA: { key: Criterion; label: string; prefix?: string; suffix: (n: number) => string }[] = [
  { key: "percent", label: "Share of the last top-up", suffix: () => "%" },
  { key: "amount", label: "Credit at or below", prefix: "€", suffix: () => "" },
  { key: "days", label: "Days left at or below", suffix: (n) => (n === 1 ? "day" : "days") },
];

/**
 * Low and Critical: each condition optional (tick it to use it); the level is
 * reached when ANY ticked condition is. Stopped and Resumed follow the stop
 * threshold in Settings.
 */
export function LevelRulesEditor({ value, onChange, readOnly, stopThreshold }: { value: LevelRules; onChange?: (v: LevelRules) => void; readOnly?: boolean; stopThreshold: string }) {
  const { t } = useI18n();
  const set = (level: "low" | "critical", key: Criterion, v: number | null) => onChange?.({ ...value, [level]: { ...value[level], [key]: v } });
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)_repeat(2,minmax(0,7.5rem))] items-center gap-x-3 gap-y-2" role="table" aria-label={t("Low and Critical conditions")}>
        <span role="columnheader" className="text-small text-fg-3">
          {t("Condition")}
        </span>
        <span role="columnheader" className="text-small font-medium text-warning">
          {t("Low")}
        </span>
        <span role="columnheader" className="text-small font-medium text-danger">
          {t("Critical")}
        </span>
        {CRITERIA.map((c) => (
          <CriterionRow key={c.key} label={t(c.label)}>
            {(["low", "critical"] as const).map((level) => (
              <CriterionCell
                key={level}
                rule={value[level]}
                criterion={c.key}
                prefix={c.prefix}
                suffix={(n) => t(c.suffix(n))}
                readOnly={readOnly}
                onChange={(v) => set(level, c.key, v)}
                fallback={DEFAULT_RULES[level][c.key]!}
                label={t("{level}: {condition}", { level: t(LEVEL_LABEL[level]), condition: t(c.label) })}
              />
            ))}
          </CriterionRow>
        ))}
      </div>
      <dl className="grid gap-1.5 border-t border-border pt-3 text-small">
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 font-medium text-danger">{t("Stopped")}</dt>
          <dd className="text-fg-2">{t("The credit reaches the stop threshold ({amount}, in Settings): every eSIM stops.", { amount: formatMoney(stopThreshold) })}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 font-medium text-accent">{t("Resumed")}</dt>
          <dd className="text-fg-2">{t("A top-up brings the credit back above it: everything resumes.")}</dd>
        </div>
      </dl>
    </div>
  );
}

function CriterionRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span role="rowheader" className="text-body">
        {label}
      </span>
      {children}
    </>
  );
}

function CriterionCell({ rule, criterion, prefix, suffix, readOnly, onChange, fallback, label }: { rule: LevelRule; criterion: Criterion; prefix?: string; suffix: (n: number) => string; readOnly?: boolean; onChange: (v: number | null) => void; fallback: number; label: string }) {
  const id = useId();
  const v = rule[criterion];
  const on = v !== null;
  const unit = suffix(v ?? fallback);
  return (
    <span role="cell" className="flex items-center gap-2">
      <Checkbox checked={on} disabled={readOnly} onCheckedChange={(c) => onChange(c ? fallback : null)} aria-label={label} />
      <span className="relative min-w-0 flex-1">
        {prefix ? <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-small text-fg-3">{prefix}</span> : null}
        <Input
          id={id}
          aria-label={label}
          inputMode="decimal"
          disabled={!on}
          readOnly={readOnly}
          value={on ? String(v) : ""}
          placeholder="—"
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d.]/g, "");
            onChange(raw === "" ? 0 : Number(raw));
          }}
          className={cn("h-9 text-right tabular", prefix ? "pl-6" : "", unit ? (unit.length > 2 ? "pr-11" : "pr-7") : "")}
        />
        {unit ? <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-small text-fg-3">{unit}</span> : null}
      </span>
    </span>
  );
}

/** "25% of the last top-up, €50 or 3 days left" — a rule in words. */
export function ruleText(rule: LevelRule, t: (s: string, v?: Record<string, string | number>) => string) {
  const parts: string[] = [];
  if (rule.percent !== null) parts.push(t("{n}% of the last top-up", { n: rule.percent }));
  if (rule.amount !== null) parts.push(formatMoney(rule.amount));
  if (rule.days !== null) parts.push(t(rule.days === 1 ? "{n} day left" : "{n} days left", { n: rule.days }));
  return parts.length ? parts.join(t(" or ")) : t("Off");
}

const WHO: { key: "owner" | "assistants" | "extraEmails"; label: string; hint: string }[] = [
  { key: "owner", label: "Reseller owner", hint: "The reseller's own account" },
  { key: "assistants", label: "Assistants with wallet access", hint: "Each can narrow their own channels" },
  { key: "extraEmails", label: "Extra email addresses", hint: "Added by the reseller; email only" },
];

/**
 * Who gets each level (columns), and on which channels. Channels are shown
 * only where they are edited (the defaults); a reseller override changes the
 * recipients only.
 */
export function RecipientMatrix({
  recipients,
  onRecipients,
  channels,
  onChannels,
  staff,
  readOnly,
}: {
  recipients: Record<NotifyLevel, RecipientSet>;
  onRecipients?: (v: Record<NotifyLevel, RecipientSet>) => void;
  channels?: Record<NotifyLevel, ChannelSet>;
  onChannels?: (v: Record<NotifyLevel, ChannelSet>) => void;
  staff: StaffRecipient[];
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const setWho = (level: NotifyLevel, patch: Partial<RecipientSet>) => onRecipients?.({ ...recipients, [level]: { ...recipients[level], ...patch } });
  const setCh = (level: NotifyLevel, patch: Partial<ChannelSet>) => channels && onChannels?.({ ...channels, [level]: { ...channels[level], ...patch } });
  const head = "px-2 pb-2 text-center text-small font-medium";
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[560px] border-separate border-spacing-0 text-body">
        <caption className="sr-only">{t("Recipients and channels per level")}</caption>
        <thead>
          <tr>
            <th scope="col" className="pb-2 text-left text-small font-normal text-fg-3">
              {t("Who")}
            </th>
            {NOTIFY_LEVELS.map((l) => (
              <th key={l} scope="col" className={cn(head, l === "low" ? "text-warning" : l === "resumed" ? "text-accent" : "text-danger")}>
                {t(LEVEL_LABEL[l])}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WHO.map((w) => (
            <tr key={w.key}>
              <th scope="row" className="border-t border-border py-2 pr-3 text-left font-normal">
                {t(w.label)}
                <span className="block text-small text-fg-3">{t(w.hint)}</span>
              </th>
              {NOTIFY_LEVELS.map((l) => (
                <td key={l} className="border-t border-border px-2 py-2 text-center">
                  <Switch
                    checked={recipients[l][w.key]}
                    disabled={readOnly}
                    onCheckedChange={(on) => setWho(l, { [w.key]: on })}
                    aria-label={t("{who} on {level}", { who: t(w.label), level: t(LEVEL_LABEL[l]) })}
                  />
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <th scope="row" className="border-t border-border py-2 pr-3 text-left font-normal">
              {t("Admins and staff")}
              <span className="block text-small text-fg-3">{t("Our people, chosen by name")}</span>
            </th>
            {NOTIFY_LEVELS.map((l) => (
              <td key={l} className="border-t border-border px-1 py-2 text-center">
                <StaffPicker staff={staff} value={recipients[l].staffUserIds} onChange={(ids) => setWho(l, { staffUserIds: ids })} readOnly={readOnly} level={t(LEVEL_LABEL[l])} />
              </td>
            ))}
          </tr>
          {channels ? (
            <>
              <tr>
                <th scope="colgroup" colSpan={5} className="pb-1 pt-4 text-left text-small font-normal text-fg-3">
                  {t("Channels")}
                </th>
              </tr>
              {(["email", "inApp"] as const).map((c) => (
                <tr key={c}>
                  <th scope="row" className="border-t border-border py-2 pr-3 text-left font-normal">
                    {t(c === "email" ? "Email" : "In-app")}
                    <span className="block text-small text-fg-3">{t(c === "email" ? "To every address above" : "The bell and the Notifications page")}</span>
                  </th>
                  {NOTIFY_LEVELS.map((l) => (
                    <td key={l} className="border-t border-border px-2 py-2 text-center">
                      <Switch checked={channels[l][c]} disabled={readOnly} onCheckedChange={(on) => setCh(l, { [c]: on })} aria-label={t("{channel} on {level}", { channel: t(c === "email" ? "Email" : "In-app"), level: t(LEVEL_LABEL[l]) })} />
                    </td>
                  ))}
                </tr>
              ))}
            </>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** Choose admins and staff for one level. */
function StaffPicker({ staff, value, onChange, readOnly, level }: { staff: StaffRecipient[]; value: string[]; onChange: (ids: string[]) => void; readOnly?: boolean; level: string }) {
  const { t } = useI18n();
  const chosen = staff.filter((s) => value.includes(s.id));
  const label = chosen.length === 0 ? t("No one") : chosen.length === 1 ? chosen[0]!.name.split(" ")[0]! : t("{n} people", { n: chosen.length });
  if (readOnly)
    return (
      <span className={cn("text-small", chosen.length ? "text-fg" : "text-fg-3")} title={chosen.map((s) => s.name).join(", ")}>
        {label}
      </span>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("h-8 max-w-full gap-1 px-2", !chosen.length && "text-fg-3")} aria-label={t("Admins and staff on {level}: {who}", { level, who: chosen.map((s) => s.name).join(", ") || t("No one") })}>
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.5} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="min-w-56">
        <DropdownMenuLabel>{t("Admins and staff on {level}", { level })}</DropdownMenuLabel>
        {staff.map((s) => {
          const on = value.includes(s.id);
          return (
            <DropdownMenuItem
              key={s.id}
              onSelect={(e) => {
                e.preventDefault();
                onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id]);
              }}
            >
              <Checkbox checked={on} tabIndex={-1} aria-hidden="true" className="pointer-events-none" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{s.name}</span>
                <span className="truncate text-small text-fg-3">{t(s.role === "admin" ? "Admin" : "Staff")} · {s.email}</span>
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A two-part toggle for one person and one level: email and in-app. */
export function ChannelToggles({ value, onChange, allowed, emailLocked, readOnly, label }: { value: ChannelSet; onChange: (v: ChannelSet) => void; allowed: ChannelSet; emailLocked?: boolean; readOnly?: boolean; label: string }) {
  const { t } = useI18n();
  const chip = (key: "email" | "inApp", text: string) => {
    const off = !allowed[key];
    const locked = key === "email" && emailLocked;
    const on = !off && value[key];
    return (
      <button
        type="button"
        aria-pressed={on}
        disabled={readOnly || off || locked}
        onClick={() => onChange({ ...value, [key]: !value[key] })}
        title={off ? t("Off for everyone on this level") : locked ? t("The owner always gets Critical and Stopped emails") : undefined}
        aria-label={`${label}: ${t(text)}`}
        className={cn(
          "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-small font-medium transition-colors duration-[180ms] focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed",
          on ? "border-transparent bg-primary-solid/15 text-fg shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border text-fg-3",
          off && "opacity-40",
          !readOnly && !off && !locked && "hover:text-fg",
        )}
      >
        {locked ? <Lock className="size-3" strokeWidth={1.75} /> : null}
        {t(text)}
      </button>
    );
  };
  return (
    <span className="inline-flex gap-1">
      {chip("email", "Email")}
      {chip("inApp", "In-app")}
    </span>
  );
}
