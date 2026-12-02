"use client";

import { useId, useState } from "react";
import { Lock, Plus, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "./confirm-dialog";
import { CardHeading, ChannelToggles, LEVEL_LABEL, LevelRulesEditor, RecipientMatrix, ruleText } from "./credit-notify-fields";
import { GlassCard } from "./glass-card";
import { SentNotificationsTable } from "./sent-notifications";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { creditNotificationsApi } from "@/lib/api/credit-notifications";
import { errorMessage } from "@/lib/api/errors";
import { useI18n } from "@/lib/i18n";
import { isEmail, NOTIFY_LEVELS, validateRules, type ChannelSet, type NotifyLang, type NotifyLevel, type PersonalThreshold } from "@/lib/platform/credit-notifications";
import { formatDate } from "@/lib/platform/dates";
import { formatMoney } from "@/lib/platform/money";
import type { MyCreditNotificationsInput, ResellerCreditNotifications, StaffRecipient } from "@/lib/platform/types";

const MAX_EXTRA = 5;

/**
 * Reseller page › Credit alerts (admins edit, staff see): override this
 * reseller's Low / Critical conditions and recipients, or reset them to the
 * defaults; what the reseller set for their own people; and what was sent.
 */
export function ResellerCreditAlertsTab({ resellerId }: { resellerId: string }) {
  const { data, error } = useResource(() => creditNotificationsApi.getResellerCreditNotifications(resellerId), ["reseller-credit-notify", resellerId]);
  const staff = useResource(() => creditNotificationsApi.getCreditNotificationSettings().then((x) => x.staff), ["credit-notify-staff"]);
  const { me, rules } = usePermission();
  const { t } = useI18n();
  if (error) return <p className="text-body text-danger">{errorMessage(error)}</p>;
  return (
    <div className="flex flex-col gap-4">
      {!data || !staff.data ? <Skeleton className="h-80" /> : <OverrideForm key={JSON.stringify(data)} initial={data} staff={staff.data} readOnly={!rules.canEditCreditNotifications(me)} />}
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-section font-semibold">{t("Sent notifications")}</h2>
          <p className="text-small text-fg-2">{t("Every credit notification to this reseller's people and to ours.")}</p>
        </div>
        <SentNotificationsTable resellerId={resellerId} />
      </section>
    </div>
  );
}

function OverrideForm({ initial, staff, readOnly }: { initial: ResellerCreditNotifications; staff: StaffRecipient[]; readOnly: boolean }) {
  const { t } = useI18n();
  const [ownRules, setOwnRules] = useState(initial.overridden.rules);
  const [ownRecipients, setOwnRecipients] = useState(initial.overridden.recipients);
  const [rulesV, setRules] = useState(() => structuredClone(initial.rules));
  const [recipientsV, setRecipients] = useState(() => structuredClone(initial.recipients));
  const [resetting, setResetting] = useState(false);
  const { run, pending } = useAction();
  const input = { rules: ownRules ? rulesV : null, recipients: ownRecipients ? recipientsV : null };
  const saved = { rules: initial.overridden.rules ? initial.rules : null, recipients: initial.overridden.recipients ? initial.recipients : null };
  const dirty = JSON.stringify(input) !== JSON.stringify(saved);
  const problem = ownRules ? validateRules(rulesV) : null;
  const any = initial.overridden.rules || initial.overridden.recipients;

  const toggle = (which: "rules" | "recipients", on: boolean) => {
    if (which === "rules") {
      setOwnRules(on);
      if (!on) setRules(structuredClone(initial.defaults.rules));
    } else {
      setOwnRecipients(on);
      if (!on) setRecipients(structuredClone(initial.defaults.recipients));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="mr-auto text-body text-fg-2">
          {any && initial.overridden.at
            ? t("Overridden for {name} by {who} on {date}. Everything else follows the defaults.", { name: initial.resellerName, who: initial.overridden.by ?? "—", date: formatDate(initial.overridden.at) })
            : t("{name} follows the defaults in Credit alerts › Notification settings.", { name: initial.resellerName })}
        </p>
        {!readOnly ? (
          <>
            <Button variant="ghost" size="sm" disabled={!any || pending} onClick={() => setResetting(true)}>
              <RotateCcw strokeWidth={1.5} />
              Reset to defaults
            </Button>
            <Button size="sm" disabled={!dirty || pending || !!problem} onClick={() => run(() => creditNotificationsApi.updateResellerCreditOverrides(initial.resellerId, input), { success: "Credit alerts saved" })}>
              Save credit alerts
            </Button>
          </>
        ) : null}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col gap-4">
          <GlassCard className="flex flex-col gap-4">
            <CardHeading
              title="Levels"
              description={ownRules ? "Only for this reseller." : "The defaults."}
              actions={<OverrideSwitch on={ownRules} onChange={(on) => toggle("rules", on)} readOnly={readOnly} label="Override levels" />}
            />
            <LevelRulesEditor value={rulesV} onChange={setRules} readOnly={readOnly || !ownRules} stopThreshold={initial.stopThreshold} />
            {problem ? <p className="text-small text-danger">{t(problem)}</p> : null}
          </GlassCard>
          <OwnSettingsSummary data={initial} />
        </div>
        <GlassCard className="flex flex-col gap-3">
          <CardHeading
            title="Recipients"
            description={ownRecipients ? "Only for this reseller. Channels follow the defaults." : "The defaults. Channels follow the defaults too."}
            actions={<OverrideSwitch on={ownRecipients} onChange={(on) => toggle("recipients", on)} readOnly={readOnly} label="Override recipients" />}
          />
          <RecipientMatrix recipients={recipientsV} onRecipients={setRecipients} staff={staff} readOnly={readOnly || !ownRecipients} />
        </GlassCard>
      </div>
      <ConfirmDialog
        open={resetting}
        onOpenChange={setResetting}
        title={t("Reset {name} to the defaults?", { name: initial.resellerName })}
        description="Their Low and Critical levels and recipients follow the defaults again. What the reseller set for their own people stays."
        confirmLabel="Reset to defaults"
        onConfirm={async () => {
          const r = await run(() => creditNotificationsApi.resetResellerCreditOverrides(initial.resellerId), { success: "Credit alerts reset to defaults" });
          if (r.ok) setResetting(false);
        }}
      />
    </div>
  );
}

function OverrideSwitch({ on, onChange, readOnly, label }: { on: boolean; onChange: (on: boolean) => void; readOnly: boolean; label: string }) {
  const { t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-small text-fg-2">
      {t("Override")}
      <Switch checked={on} disabled={readOnly} onCheckedChange={onChange} aria-label={t(label)} />
    </label>
  );
}

/** What the reseller set themselves (read only for us). */
function OwnSettingsSummary({ data }: { data: ResellerCreditNotifications }) {
  const { t } = useI18n();
  const p = data.personalThreshold;
  return (
    <GlassCard className="flex flex-col gap-3">
      <CardHeading title="Set by the reseller" description="In their Notifications settings; we can't change these." />
      <dl className="grid gap-2.5 text-body">
        <div className="flex justify-between gap-4">
          <dt className="text-fg-2">{t("Extra email addresses")}</dt>
          <dd className="min-w-0 text-right">{data.extraEmails.length ? data.extraEmails.map((e) => <span key={e} className="block truncate">{e}</span>) : <span className="text-fg-3">{t("None")}</span>}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-fg-2">{t("Their own alert")}</dt>
          <dd>{p ? (p.kind === "amount" ? t("at {amount}", { amount: formatMoney(p.value) }) : t(p.value === 1 ? "at {n} day left" : "at {n} days left", { n: p.value })) : <span className="text-fg-3">{t("Off")}</span>}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-fg-2">{t("Email language")}</dt>
          <dd>{t(data.language === "it" ? "Italian" : "English")}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-fg-2">{t("People who narrowed their channels")}</dt>
          <dd>{data.people.filter((x) => NOTIFY_LEVELS.some((l) => !x.channels[l].email || !x.channels[l].inApp)).map((x) => x.name).join(", ") || <span className="text-fg-3">{t("None")}</span>}</dd>
        </div>
      </dl>
    </GlassCard>
  );
}

// ------------------------------------------------------------------ the reseller side

/**
 * Settings › Notifications › Credit alerts, for the reseller and their
 * assistants with wallet access: when they are notified (read only), their
 * own extra threshold, extra email addresses, the email language, and each
 * person's channels. The reseller and assistants who manage the wallet edit;
 * the owner's Critical and Stopped emails can't be turned off.
 */
export function MyCreditNotifications() {
  const { data, error } = useResource(() => creditNotificationsApi.getMyCreditNotifications(), ["my-credit-notify"]);
  if (error) return <p className="text-body text-danger">{errorMessage(error)}</p>;
  if (!data) return <Skeleton className="h-96" />;
  return <MyForm key={JSON.stringify(data)} initial={data} />;
}

function toInput(d: ResellerCreditNotifications): MyCreditNotificationsInput {
  return {
    extraEmails: [...d.extraEmails],
    personalThreshold: d.personalThreshold ? { ...d.personalThreshold } : null,
    language: d.language,
    userChannels: Object.fromEntries(d.people.map((p) => [p.userId, structuredClone(p.channels)])),
  };
}

function MyForm({ initial }: { initial: ResellerCreditNotifications }) {
  const { t } = useI18n();
  const readOnly = !initial.canEditOwn;
  const [v, setV] = useState<MyCreditNotificationsInput>(() => toInput(initial));
  const [email, setEmail] = useState("");
  const { run, pending } = useAction();
  const dirty = JSON.stringify(v) !== JSON.stringify(toInput(initial));
  const emailId = useId();
  const valueId = useId();
  const typed = email.trim().toLowerCase();
  const emailProblem = typed && !isEmail(typed) ? "Enter an email address." : v.extraEmails.includes(typed) ? "That address is already on the list." : null;
  const addEmail = () => {
    if (!typed || emailProblem || v.extraEmails.length >= MAX_EXTRA) return;
    setV((s) => ({ ...s, extraEmails: [...s.extraEmails, typed] }));
    setEmail("");
  };
  const setChannel = (userId: string, level: NotifyLevel, ch: ChannelSet) => setV((s) => ({ ...s, userChannels: { ...s.userChannels, [userId]: { ...s.userChannels[userId], [level]: ch } } }));
  const p = v.personalThreshold;
  const setPersonal = (next: PersonalThreshold | null) => setV((s) => ({ ...s, personalThreshold: next }));
  const pInvalid = !!p && !(p.value > 0 && (p.kind === "amount" || p.value <= 60));

  return (
    <div className="flex flex-col gap-4 pb-4">
      {readOnly ? <p className="text-small text-fg-2">{t("Only the account owner, or an assistant who manages the wallet, can change these.")}</p> : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col gap-4">
          <GlassCard className="flex flex-col gap-3">
            <CardHeading title="When you're notified" description="Set by your provider. Each is sent once when your credit reaches it." />
            <dl className="grid gap-2 text-body">
              <LevelLine level="low" text={ruleText(initial.rules.low, t)} />
              <LevelLine level="critical" text={ruleText(initial.rules.critical, t)} />
              <LevelLine level="stopped" text={t("Credit reaches {amount}: every eSIM stops until a top-up", { amount: formatMoney(initial.stopThreshold) })} />
              <LevelLine level="resumed" text={t("A top-up brings it back above: everything resumes")} />
            </dl>
          </GlassCard>
          <GlassCard className="flex flex-col gap-3">
            <CardHeading title="Your own alert" description="One extra early warning, for your people only. Sent once, then again after the credit has gone back above it." />
            <div className="grid items-center gap-2 sm:grid-cols-[1fr_150px_120px]">
              <label htmlFor={valueId} className="text-body">
                {t("Tell us when")}
              </label>
              <Select
                value={p?.kind ?? "off"}
                disabled={readOnly}
                onValueChange={(k) => setPersonal(k === "off" ? null : { kind: k as PersonalThreshold["kind"], value: k === "amount" ? 150 : 5 })}
              >
                <SelectTrigger aria-label={t("Kind of alert")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Off</SelectItem>
                  <SelectItem value="amount">Credit at or below</SelectItem>
                  <SelectItem value="days">Days left at or below</SelectItem>
                </SelectContent>
              </Select>
              <span className="relative">
                {p?.kind === "amount" ? <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3">€</span> : null}
                <Input
                  id={valueId}
                  inputMode="decimal"
                  disabled={!p}
                  readOnly={readOnly}
                  value={p ? String(p.value) : ""}
                  placeholder="—"
                  onChange={(e) => p && setPersonal({ ...p, value: Number(e.target.value.replace(/[^\d.]/g, "") || 0) })}
                  className={`text-right tabular ${p?.kind === "amount" ? "pl-7" : ""} ${p?.kind === "days" ? "pr-12" : ""}`}
                />
                {p?.kind === "days" ? <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-small text-fg-3">{t("days")}</span> : null}
              </span>
            </div>
            {pInvalid ? <p className="text-small text-danger">{t(p!.kind === "days" ? "Days left must be between 1 and 60." : "The amount must be above €0.")}</p> : null}
          </GlassCard>
          <GlassCard className="flex flex-col gap-3">
            <CardHeading title="Extra email addresses" description={t("Up to {n} more addresses get the emails, for example your accounts team.", { n: MAX_EXTRA })} />
            {v.extraEmails.length ? (
              <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
                {v.extraEmails.map((e) => (
                  <li key={e} className="flex items-center justify-between gap-2 py-1.5 pl-3 pr-1.5">
                    <span className="min-w-0 truncate">{e}</span>
                    {!readOnly ? (
                      <Button variant="ghost" size="icon-sm" aria-label={t("Remove {email}", { email: e })} onClick={() => setV((s) => ({ ...s, extraEmails: s.extraEmails.filter((x) => x !== e) }))}>
                        <X strokeWidth={1.5} />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-small text-fg-3">{t("No extra addresses.")}</p>
            )}
            {!readOnly ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  addEmail();
                }}
              >
                <Input id={emailId} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" aria-label={t("Email address to add")} disabled={v.extraEmails.length >= MAX_EXTRA} />
                <Button type="submit" variant="secondary" disabled={!typed || !!emailProblem || v.extraEmails.length >= MAX_EXTRA}>
                  <Plus strokeWidth={1.75} />
                  Add
                </Button>
              </form>
            ) : null}
            {emailProblem ? <p className="text-small text-danger">{t(emailProblem)}</p> : null}
          </GlassCard>
        </div>
        <GlassCard className="flex flex-col gap-3">
          <CardHeading
            title="Your team"
            description="Choose how each person hears about each level. Channels your provider turned off are greyed out."
            actions={
              <Select value={v.language} disabled={readOnly} onValueChange={(x) => setV((s) => ({ ...s, language: x as NotifyLang }))}>
                <SelectTrigger className="h-9 w-36" aria-label={t("Email language")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">English</SelectItem>
                  <SelectItem value="it">Italian</SelectItem>
                </SelectContent>
              </Select>
            }
          />
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[620px] border-separate border-spacing-0 text-body">
              <caption className="sr-only">{t("Channels per person and level")}</caption>
              <thead>
                <tr>
                  <th scope="col" className="pb-2 text-left text-small font-normal text-fg-3">
                    {t("Person")}
                  </th>
                  {NOTIFY_LEVELS.map((l) => (
                    <th key={l} scope="col" className={`px-1 pb-2 text-center text-small font-medium ${l === "low" ? "text-warning" : l === "resumed" ? "text-accent" : "text-danger"}`}>
                      {t(LEVEL_LABEL[l])}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {initial.people.map((person) => {
                  const owner = person.role === "reseller";
                  const reached = (l: NotifyLevel) => (owner ? initial.recipients[l].owner : initial.recipients[l].assistants);
                  return (
                    <tr key={person.userId}>
                      <th scope="row" className="border-t border-border py-2.5 pr-3 text-left font-normal">
                        <span className="block font-medium">{person.name}</span>
                        <span className="block text-small text-fg-3">{t(owner ? "Owner" : "Assistant")} · {person.email}</span>
                      </th>
                      {NOTIFY_LEVELS.map((l) => (
                        <td key={l} className="border-t border-border px-1 py-2.5 text-center">
                          {reached(l) ? (
                            <ChannelToggles
                              value={v.userChannels[person.userId]?.[l] ?? { email: true, inApp: true }}
                              onChange={(ch) => setChannel(person.userId, l, ch)}
                              allowed={initial.channels[l]}
                              emailLocked={owner && (l === "critical" || l === "stopped")}
                              readOnly={readOnly}
                              label={t("{name}, {level}", { name: person.name, level: t(LEVEL_LABEL[l]) })}
                            />
                          ) : (
                            <span className="text-small text-fg-3" title={t("Your provider doesn't send this level to this person")}>
                              {t("Not sent")}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="flex items-center gap-1.5 text-small text-fg-3">
            <Lock className="size-3.5" strokeWidth={1.5} />
            {t("The owner always gets Critical and Stopped emails, so the eSIMs never stop unnoticed.")}
          </p>
        </GlassCard>
      </div>
      {!readOnly ? (
        <div className="glass-bar sticky bottom-0 -mx-1 flex items-center justify-end gap-2 rounded-card border border-border px-4 py-3">
          <span className="mr-auto text-small text-fg-3">{t(dirty ? "Unsaved changes" : "All changes saved")}</span>
          <Button variant="ghost" disabled={!dirty || pending} onClick={() => setV(toInput(initial))}>
            Discard
          </Button>
          <Button disabled={!dirty || pending || pInvalid} onClick={() => run(() => creditNotificationsApi.updateMyCreditNotifications(v), { success: "Notification settings saved" })}>
            Save notification settings
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function LevelLine({ level, text }: { level: NotifyLevel; text: string }) {
  const { t } = useI18n();
  return (
    <div className="flex gap-3">
      <dt className={`w-20 shrink-0 font-medium ${level === "low" ? "text-warning" : level === "resumed" ? "text-accent" : "text-danger"}`}>{t(LEVEL_LABEL[level])}</dt>
      <dd className="text-fg-2">{text}</dd>
    </div>
  );
}
