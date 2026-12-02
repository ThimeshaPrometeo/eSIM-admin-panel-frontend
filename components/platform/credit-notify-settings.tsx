"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { CardHeading, LEVEL_LABEL, LevelRulesEditor, RecipientMatrix, ViewSwitch } from "./credit-notify-fields";
import { FitScroll } from "./fit-page";
import { GlassCard } from "./glass-card";
import { useAction } from "@/hooks/use-action";
import { usePermission } from "@/hooks/use-permission";
import { useResource } from "@/hooks/use-resource";
import { creditNotificationsApi } from "@/lib/api/credit-notifications";
import { errorMessage } from "@/lib/api/errors";
import { useI18n } from "@/lib/i18n";
import {
  emailVars,
  NOTIFY_LEVELS,
  PLACEHOLDERS,
  renderTemplate,
  SAMPLE_VARS,
  templateFor,
  unknownPlaceholders,
  validateRules,
  type CreditNotificationSettings,
  type NotifyLang,
  type NotifyLevel,
} from "@/lib/platform/credit-notifications";
import type { CreditNotificationSettingsView, TestEmail } from "@/lib/platform/types";

const LANG_LABEL: Record<NotifyLang, string> = { en: "English", it: "Italian" };

/**
 * Reseller management › Credit alerts › Notification settings (spec 8.15a):
 * the defaults every reseller gets — Low and Critical conditions, who gets
 * each level on which channel, how often, and the emails. Admins edit; staff
 * see them read only. Overrides per reseller are on the reseller's page.
 */
export function CreditNotifySettingsPanel() {
  const { data, error } = useResource(() => creditNotificationsApi.getCreditNotificationSettings(), ["credit-notify-settings"]);
  const { me, rules } = usePermission();
  if (error) return <p className="text-body text-danger">{errorMessage(error)}</p>;
  if (!data) return <Skeleton className="h-96" />;
  return <SettingsForm key={JSON.stringify(data)} initial={data} readOnly={!rules.canEditCreditNotifications(me)} />;
}

function pick(v: CreditNotificationSettingsView | CreditNotificationSettings): CreditNotificationSettings {
  return { rules: v.rules, recipients: v.recipients, channels: v.channels, reminder: v.reminder, adminDailySummary: v.adminDailySummary, templates: v.templates };
}

function SettingsForm({ initial, readOnly }: { initial: CreditNotificationSettingsView; readOnly: boolean }) {
  const { t } = useI18n();
  const [v, setV] = useState<CreditNotificationSettings>(() => structuredClone(pick(initial)));
  const { run, pending } = useAction();
  const dirty = JSON.stringify(v) !== JSON.stringify(pick(initial));
  const problem = validateRules(v.rules);
  const hoursId = useId();

  return (
    <FitScroll>
      <div className="flex flex-col gap-4 pb-4">
        {readOnly ? <p className="text-small text-fg-2">{t("Only an administrator can change these settings.")}</p> : null}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="flex flex-col gap-4">
            <GlassCard className="flex flex-col gap-4">
              <CardHeading title="Levels" description="Low and Critical are reached when any ticked condition is. The same levels set each wallet's credit status." />
              <LevelRulesEditor value={v.rules} onChange={(rules) => setV((s) => ({ ...s, rules }))} readOnly={readOnly} stopThreshold={initial.stopThreshold} />
              {problem && !readOnly ? <p className="text-small text-danger">{t(problem)}</p> : null}
            </GlassCard>
            <GlassCard className="flex flex-col gap-4">
              <CardHeading title="Frequency" description="Each level is sent once when it is reached; nothing repeats while the credit stays there." />
              <label className="flex items-start justify-between gap-4">
                <span className="text-body">
                  {t("Remind while Critical or Stopped")}
                  <span className="block text-small text-fg-3">{t("Sends the level again until a top-up.")}</span>
                </span>
                <Switch checked={v.reminder.enabled} disabled={readOnly} onCheckedChange={(on) => setV((s) => ({ ...s, reminder: { ...s.reminder, enabled: on } }))} aria-label={t("Remind while Critical or Stopped")} />
              </label>
              <div className="grid items-center gap-2 sm:grid-cols-[1fr_140px]">
                <label htmlFor={hoursId} className={v.reminder.enabled ? "text-body" : "text-body text-fg-3"}>
                  {t("Remind every")}
                </label>
                <span className="relative">
                  <Input
                    id={hoursId}
                    inputMode="numeric"
                    disabled={!v.reminder.enabled}
                    readOnly={readOnly}
                    value={String(v.reminder.everyHours)}
                    onChange={(e) => setV((s) => ({ ...s, reminder: { ...s.reminder, everyHours: Number(e.target.value.replace(/\D/g, "") || 0) } }))}
                    className="pr-16 text-right tabular"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-small text-fg-3">{t("hours")}</span>
                </span>
              </div>
              <label className="flex items-start justify-between gap-4 border-t border-border pt-4">
                <span className="text-body">
                  {t("Daily summary for admins and staff")}
                  <span className="block text-small text-fg-3">{t("One email at 08:00 instead of one per notification. In-app stays immediate.")}</span>
                </span>
                <Switch checked={v.adminDailySummary} disabled={readOnly} onCheckedChange={(on) => setV((s) => ({ ...s, adminDailySummary: on }))} aria-label={t("Daily summary for admins and staff")} />
              </label>
            </GlassCard>
          </div>
          <div className="flex flex-col gap-4">
            <GlassCard className="flex flex-col gap-3">
              <CardHeading title="Recipients and channels" description="Assistants and the reseller can narrow their own channels in their settings, but the owner always gets Critical and Stopped emails." />
              <RecipientMatrix
                recipients={v.recipients}
                onRecipients={(recipients) => setV((s) => ({ ...s, recipients }))}
                channels={v.channels}
                onChannels={(channels) => setV((s) => ({ ...s, channels }))}
                staff={initial.staff}
                readOnly={readOnly}
              />
            </GlassCard>
            <TemplateEditor templates={v.templates} onChange={(templates) => setV((s) => ({ ...s, templates }))} readOnly={readOnly} />
          </div>
        </div>
        {!readOnly ? (
          <div className="glass-bar sticky bottom-0 -mx-1 flex items-center justify-end gap-2 rounded-card border border-border px-4 py-3">
            <span className="mr-auto text-small text-fg-3">{t(dirty ? "Unsaved changes" : "All changes saved")}</span>
            <Button variant="ghost" disabled={!dirty || pending} onClick={() => setV(structuredClone(pick(initial)))}>
              Discard
            </Button>
            <Button disabled={!dirty || pending || !!problem} onClick={() => run(() => creditNotificationsApi.updateCreditNotificationSettings(v), { success: "Notification settings saved" })}>
              Save notification settings
            </Button>
          </div>
        ) : null}
      </div>
    </FitScroll>
  );
}

/** Subject and body per level and language, with the placeholders, a live preview and a test email. */
function TemplateEditor({ templates, onChange, readOnly }: { templates: CreditNotificationSettings["templates"]; onChange: (v: CreditNotificationSettings["templates"]) => void; readOnly: boolean }) {
  const { t } = useI18n();
  const [level, setLevel] = useState<NotifyLevel>("low");
  const [lang, setLang] = useState<NotifyLang>("en");
  const [test, setTest] = useState<TestEmail | null>(null);
  const [sending, setSending] = useState(false);
  const body = useRef<HTMLTextAreaElement>(null);
  const subjectId = useId();
  const bodyId = useId();
  const cur = templates[lang][level];
  const shown = templateFor(templates, level, lang);
  const fallsBack = lang !== "en" && (!cur.subject.trim() || !cur.body.trim());
  const vars = useMemo(() => emailVars(lang, SAMPLE_VARS), [lang]);
  const unknown = unknownPlaceholders(cur.subject + cur.body);
  const set = (patch: Partial<typeof cur>) => onChange({ ...templates, [lang]: { ...templates[lang], [level]: { ...cur, ...patch } } });

  /** Puts a placeholder at the cursor in the body. */
  const insert = (p: string) => {
    const el = body.current;
    const token = `{${p}}`;
    if (!el) return set({ body: cur.body + token });
    const at = el.selectionStart ?? cur.body.length;
    const end = el.selectionEnd ?? at;
    set({ body: cur.body.slice(0, at) + token + cur.body.slice(end) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at + token.length, at + token.length);
    });
  };

  const sendTest = async () => {
    setSending(true);
    try {
      const r = await creditNotificationsApi.sendTestCreditEmail({ level, language: lang, template: shown });
      setTest(r);
      toast.success(t("Test email sent to {email}", { email: r.to }), { description: t("Demo: it isn't really sent; here is what it looks like.") });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <GlassCard className="flex flex-col gap-4">
      <CardHeading
        title="Emails"
        description="One email per level and language. A reseller gets the language set in their notification settings; an empty Italian email uses the English one."
        actions={
          <Select value={lang} onValueChange={(x) => setLang(x as NotifyLang)}>
            <SelectTrigger className="h-9 w-32" aria-label={t("Email language")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["en", "it"] as const).map((l) => (
                <SelectItem key={l} value={l}>
                  {LANG_LABEL[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <ViewSwitch label="Email for level" value={level} onChange={setLevel} options={NOTIFY_LEVELS.map((l) => [l, LEVEL_LABEL[l]] as const)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={subjectId} className="text-small font-medium text-fg-2">
              {t("Subject")}
            </label>
            <Input id={subjectId} value={cur.subject} readOnly={readOnly} placeholder={fallsBack ? templates.en[level].subject : undefined} onChange={(e) => set({ subject: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={bodyId} className="text-small font-medium text-fg-2">
              {t("Body")}
            </label>
            <Textarea ref={body} id={bodyId} rows={8} value={cur.body} readOnly={readOnly} placeholder={fallsBack ? templates.en[level].body : undefined} onChange={(e) => set({ body: e.target.value })} className="min-h-40 font-mono text-small" />
          </div>
          {!readOnly ? (
            <div className="flex flex-wrap items-center gap-1.5" aria-label={t("Insert a placeholder")}>
              <span className="text-small text-fg-3">{t("Insert")}</span>
              {PLACEHOLDERS.map((p) => (
                <button key={p} type="button" onClick={() => insert(p)} className="rounded-full border border-border px-2 py-0.5 font-mono text-[12px] text-fg-2 transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-primary">
                  {`{${p}}`}
                </button>
              ))}
            </div>
          ) : null}
          {unknown.length ? <p className="text-small text-warning">{t("Unknown placeholder: {names}. It is sent as written.", { names: unknown.map((u) => `{${u}}`).join(", ") })}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-small font-medium text-fg-2">{t("Preview")}</span>
            {fallsBack ? <span className="text-small text-fg-3">{t("Using the English email")}</span> : <span className="text-small text-fg-3">{t("Sample: {name}", { name: SAMPLE_VARS.reseller })}</span>}
          </div>
          <EmailPreview subject={renderTemplate(shown.subject, vars)} body={renderTemplate(shown.body, vars)} />
          <Button variant="secondary" size="sm" className="self-start" disabled={sending || readOnly} onClick={sendTest}>
            <Send strokeWidth={1.5} />
            Send test email
          </Button>
        </div>
      </div>
      <Dialog open={!!test} onOpenChange={(o) => !o && setTest(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("Test email")}</DialogTitle>
            <DialogDescription>{test ? t("To {email} · {language} · demo: shown here instead of sent", { email: test.to, language: t(LANG_LABEL[test.language]) }) : null}</DialogDescription>
          </DialogHeader>
          {test ? <EmailPreview subject={test.subject} body={test.body} /> : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setTest(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </GlassCard>
  );
}

/** The email as the recipient sees it (plain text, links kept as written). */
export function EmailPreview({ subject, body }: { subject: string; body: string }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-40 flex-col overflow-hidden rounded-card border border-border bg-surface-1/60" aria-label={t("Email preview")}>
      <div className="border-b border-border px-4 py-2.5">
        <p className="text-small text-fg-3">{t("Subject")}</p>
        <p className="font-medium">{subject || <span className="text-fg-3">—</span>}</p>
      </div>
      <p className="whitespace-pre-line break-words px-4 py-3 text-body text-fg-2">{body || "—"}</p>
    </div>
  );
}
