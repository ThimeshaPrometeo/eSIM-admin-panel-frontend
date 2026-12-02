"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRightLeft, Check, Eye, Gauge, MessageSquare, Pencil, RefreshCw, Search, Signal, SignalZero, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { useAction } from "@/hooks/use-action";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/errors";
import { esimsApi } from "@/lib/api/esims";
import { peopleApi } from "@/lib/api/people";
import { formatDateTime } from "@/lib/platform/dates";
import { esimDisplayName, formatSpeed, isValidSender, LABEL_MAX, maskLast4, smsInfo, SPEED_LIMITS, transferBlockers } from "@/lib/platform/esim-rules";
import { esimStatus, installStatus, PLAN_STATE } from "@/lib/platform/status";
import type { Customer, EsimDetail, SupportChange } from "@/lib/platform/types";
import { cn } from "@/lib/utils";
import { CopyButton } from "./fields";
import { SectionCard } from "./glass-card";
import { StatusChip, StatusText } from "./status-chip";
import { LastSeenText } from "./esim-name";
import { useI18n } from "@/lib/i18n";

// ------------------------------------------------------------- name and label

/**
 * The eSIM's name as the page title, with the label edited in place (the
 * pencil, or "Edit label" in the page's More menu: `editing` is controlled).
 */
export function EsimTitle({ e, canEdit, editing, onEditingChange: setEditing }: { e: EsimDetail; canEdit: boolean; editing: boolean; onEditingChange: (on: boolean) => void }) {
  const id = useId();
  const [value, setValue] = useState(e.label ?? "");
  const field = useRef<HTMLInputElement>(null);
  // opened from a menu: focus after the menu has closed and handed focus back
  useEffect(() => {
    if (!editing) return;
    const f = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(f);
  }, [editing]);
  const { run, pending } = useAction();
  const { t } = useI18n();
  const name = esimDisplayName(e);
  const save = async () => {
    const r = await run(() => esimsApi.setEsimLabel(e.id, value), { success: value.trim() ? t("Label saved") : t("Label removed") });
    if (r.ok) setEditing(false);
  };
  if (editing)
    return (
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(ev) => {
          ev.preventDefault();
          void save();
        }}
      >
        <label htmlFor={`${id}-l`} className="text-small text-fg-3">
          {t("Label")} <span className="text-fg-3">{t("(shown after the customer's name)")}</span>
        </label>
        <div className="flex items-center gap-1.5">
          <Input
            ref={field}
            id={`${id}-l`}
            value={value}
            maxLength={LABEL_MAX}
            placeholder="e.g. Italy trip"
            onChange={(ev) => setValue(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Escape") {
                setValue(e.label ?? "");
                setEditing(false);
              }
            }}
          />
          <Button type="submit" size="icon" aria-label="Save label" disabled={pending}>
            <Check strokeWidth={1.75} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cancel"
            onClick={() => {
              setValue(e.label ?? "");
              setEditing(false);
            }}
          >
            <X strokeWidth={1.5} />
          </Button>
        </div>
        <span className="text-small text-fg-3 tabular">
          {value.length}/{LABEL_MAX}
        </span>
      </form>
    );
  return (
    <div className="flex min-w-0 items-start gap-1">
      <h1 className="min-w-0 break-words text-section font-semibold" data-testid="esim-title">
        {name}
      </h1>
      {canEdit ? (
        <Tooltip content={e.label ? "Edit label" : "Add a label"}>
          <button
            type="button"
            aria-label={t(e.label ? "Edit label" : "Add a label")}
            onClick={() => {
              setValue(e.label ?? "");
              setEditing(true);
            }}
            className="grid size-7 shrink-0 place-items-center rounded-[8px] text-fg-3 hover:bg-surface-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Pencil className="size-3.5" strokeWidth={1.5} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------- status line and refresh

/** A small refresh icon; the tooltip says when the eSIM was last read from the supplier. */
export function RefreshIcon({ e }: { e: EsimDetail }) {
  const { run, pending } = useAction();
  const { t, relative } = useI18n();
  const updated = e.refreshedAt ? t("Updated {when}", { when: relative(e.refreshedAt, new Date()) }) : t("Not refreshed yet");
  return (
    <Tooltip content={t("{updated}. Refresh from the supplier", { updated })}>
      <button
        type="button"
        aria-label={t("Refresh ({updated})", { updated: updated.toLowerCase() })}
        data-testid="refresh-control"
        disabled={pending}
        onClick={() =>
          run(() => esimsApi.refreshEsim(e.id), {
            success: t("eSIM refreshed"),
            description: (r) => (r.changes.length ? r.changes.map((c) => t(c)).join("; ") : t("Nothing changed.")),
          })
        }
        className="grid size-6 shrink-0 place-items-center rounded-[6px] text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
      >
        <RefreshCw className={cn("size-3.5", pending && "animate-spin motion-reduce:animate-none")} strokeWidth={1.75} />
      </button>
    </Tooltip>
  );
}

/** One line: status · install status · last seen, and the refresh icon. */
export function EsimStatusLine({ e }: { e: EsimDetail }) {
  const { t } = useI18n();
  return (
    <p className="flex min-w-0 flex-nowrap items-center gap-x-1.5 text-small text-fg-2" data-testid="status-line">
      <StatusText status={esimStatus(e.status, e.suspendedBy)} className="shrink-0" />
      <span aria-hidden="true" className="text-fg-3">·</span>
      <span className="shrink-0 whitespace-nowrap">{t(installStatus(e.installStatus, e.installStatusRaw).label)}</span>
      <span aria-hidden="true" className="shrink-0 text-fg-3">·</span>
      <span className="sr-only">{t("Last seen:")}</span>
      <LastSeenText seen={e.lastSeen} className="min-w-0 shrink" />
      <RefreshIcon e={e} />
    </p>
  );
}

// --------------------------------------------------------------- customer

/** Pick an existing customer of the eSIM's owner, add a new one, or none. */
export function CustomerPicker({ value, onChange, resellerId, scoped }: { value: Customer | null; onChange: (c: Customer | null) => void; resellerId: string | null; scoped: boolean }) {
  const id = useId();
  const [q, setQ] = useState("");
  // admin/staff: only the eSIM owner's customers (the backend refuses others)
  const { data } = useResource(() => peopleApi.listCustomers(scoped ? { q, resellerId } : { q }), [q, scoped, resellerId]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const { t } = useI18n();
  if (creating)
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${id}-n`} label="Name">
          <Input id={`${id}-n`} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id={`${id}-e`} label="Email">
          <Input id={`${id}-e`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field id={`${id}-p`} label="Phone">
          <Input id={`${id}-p`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <div className="flex gap-2 sm:col-span-3">
          <Button
            size="sm"
            disabled={name.trim().length < 2 || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const c = await peopleApi.createCustomer({ name, email, phone, ...(scoped ? { resellerId } : {}) });
                onChange(c);
                setCreating(false);
                toast.success(t("Customer added"));
              } catch (e) {
                toast.error(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Add customer
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-3" strokeWidth={1.5} />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customers" aria-label="Search customers" className="pl-9" />
      </div>
      <ul className="grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2" role="listbox" aria-label={t("Customers")}>
        {(data ?? []).slice(0, 30).map((c) => (
          <li key={c.id}>
            <button
              type="button"
              role="option"
              aria-selected={value?.id === c.id}
              onClick={() => onChange(value?.id === c.id ? null : c)}
              className={cn("flex w-full flex-col rounded-control border px-3 py-2 text-left transition-colors", value?.id === c.id ? "border-primary bg-surface-3" : "border-border hover:bg-surface-3/50")}
            >
              <span className="text-body font-medium">{c.name}</span>
              <span className="truncate text-small text-fg-3">{c.email || c.phone || t("No contact details")}</span>
            </button>
          </li>
        ))}
        {data && !data.length ? <li className="text-small text-fg-3">{t("No customers found.")}</li> : null}
      </ul>
      <div className="flex flex-wrap gap-x-4">
        <Button variant="link" size="sm" className="px-0" onClick={() => setCreating(true)}>
          Add a new customer
        </Button>
        {value ? (
          <Button variant="link" size="sm" className="px-0 text-fg-2" onClick={() => onChange(null)}>
            No customer
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** "Change" on the eSIM page's customer field: keep, change or clear. */
export function ChangeCustomerDialog({ e, open, onOpenChange, scoped }: { e: EsimDetail; open: boolean; onOpenChange: (o: boolean) => void; scoped: boolean }) {
  const current: Customer | null = e.customerId
    ? { id: e.customerId, name: e.customerName ?? "", email: e.customerEmail ?? "", phone: "", resellerId: e.resellerId, resellerName: e.resellerName, esimCount: 0, createdAt: "" }
    : null;
  const [value, setValue] = useState<Customer | null>(current);
  const { run, pending } = useAction();
  const { t } = useI18n();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setValue(current);
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Customer of {name}", { name: esimDisplayName(e) })}</DialogTitle>
          <DialogDescription>
            {e.resellerName ? t("Customers of {name}.", { name: e.resellerName }) : t("Direct-sales customers.")} {t("The change shows on the activity timeline and in the audit log.")}
          </DialogDescription>
        </DialogHeader>
        <CustomerPicker value={value} onChange={setValue} resellerId={e.resellerId} scoped={scoped} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={pending || (value?.id ?? null) === e.customerId}
            onClick={async () => {
              const r = await run(() => esimsApi.setEsimCustomer(e.id, value?.id ?? null), { success: value ? t("Customer changed") : t("Customer removed") });
              if (r.ok) onOpenChange(false);
            }}
          >
            {t(value ? "Save customer" : "Remove customer")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ----------------------------------------------------------------- device

/** EID and last device IMEI, masked, with an audit-logged reveal. */
export function DeviceCard({ e }: { e: EsimDetail }) {
  const [shown, setShown] = useState<{ eid?: string; imei?: string }>({});
  const { run, pending } = useAction();
  const { t } = useI18n();
  const rows = [
    { kind: "eid" as const, label: "EID", hint: "The phone's eSIM chip ID, from the install notification", last4: e.device.eidLast4 },
    { kind: "imei" as const, label: "Last device IMEI", hint: "The phone the eSIM was last used in", last4: e.device.imeiLast4 },
  ];
  return (
    <SectionCard title="Device" description="Shown masked; every reveal is recorded in the audit log.">
      <dl className="flex flex-col gap-4" data-testid="device-card">
        {rows.map((r) => (
          <div key={r.kind} className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <dt className="text-small text-fg-3">{t(r.label)}</dt>
              <dd className="flex items-center gap-1 font-mono text-body tabular">
                {shown[r.kind] ? (
                  <>
                    <span className="break-all">{shown[r.kind]}</span>
                    <CopyButton value={shown[r.kind]!} label={t("Copy {what}", { what: t(r.label) })} />
                  </>
                ) : r.last4 ? (
                  maskLast4(r.last4)
                ) : (
                  <span className="font-sans text-fg-3">{t("Not installed yet")}</span>
                )}
              </dd>
              <p className="text-small text-fg-3">{t(r.hint)}</p>
            </div>
            {r.last4 && !shown[r.kind] ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={async () => {
                  const x = await run(() => esimsApi.revealDeviceId(e.id, r.kind));
                  if (x.ok) setShown((s) => ({ ...s, [r.kind]: x.result }));
                }}
              >
                <Eye strokeWidth={1.5} />
                Reveal
              </Button>
            ) : null}
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

// --------------------------------------------------------------- transfer

/** Admin: transfer to another reseller or to direct sales (spec: transfer). */
export function TransferDialog({ e, open, onOpenChange }: { e: EsimDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">{open ? <TransferForm e={e} onClose={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function TransferForm({ e, onClose }: { e: EsimDetail; onClose: () => void }) {
  const id = useId();
  const blockers = transferBlockers(e.plans);
  const { data: resellers } = useResource(() => peopleApi.listResellerOptions(), ["reseller-options"]);
  const [to, setTo] = useState<string>("");
  const dest = to === "" ? undefined : to === "direct" ? null : to;
  const { data: customers } = useResource(() => peopleApi.listCustomers({ resellerId: dest ?? null }), [to], dest !== undefined);
  const [customerId, setCustomerId] = useState("none");
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  const { t, name } = useI18n();
  const owner = e.resellerName ?? t("Direct sales");
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Transfer {name}", { name: esimDisplayName(e) })}</DialogTitle>
        <DialogDescription>
          {t("Now with {owner}. The eSIM keeps its ICCID, history and usage records; reports keep past usage under {owner}.", { owner })}
        </DialogDescription>
      </DialogHeader>
      {blockers.length ? (
        <div className="flex flex-col gap-3" data-testid="transfer-blockers">
          <p className="text-body">
            {t("This eSIM can't be transferred while it has packages that are running, not started, stopped (no credit), blocked or still renewing. End them, or wait until they finish:")}
          </p>
          <ul className="flex flex-col gap-2">
            {blockers.map((b) => (
              <li key={b.plan.id} className="flex flex-wrap items-center gap-2 rounded-control border border-border px-3 py-2">
                <span className="font-medium">{name(b.plan.name)}</span>
                <StatusChip status={PLAN_STATE[b.plan.state]} className="h-5 text-[11px]" />
                {b.reason !== PLAN_STATE[b.plan.state].label && !(b.reason === "Blocked" && b.plan.state.startsWith("blocked")) ? <span className="text-small text-fg-2">{t(b.reason)}</span> : null}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-4">
            <Field id={`${id}-to`} label="Transfer to">
              <Select
                value={to}
                onValueChange={(v) => {
                  setTo(v);
                  setCustomerId("none");
                }}
              >
                <SelectTrigger id={`${id}-to`} aria-label="Transfer to">
                  <SelectValue placeholder="Choose a reseller or direct sales" />
                </SelectTrigger>
                <SelectContent>
                  {e.resellerId !== null ? <SelectItem value="direct">Direct sales</SelectItem> : null}
                  {(resellers ?? [])
                    .filter((r) => r.id !== e.resellerId)
                    .map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.status === "suspended" ? t("{name} (suspended)", { name: r.name }) : r.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id={`${id}-c`} label="New customer (optional)" hint="The current customer belongs to the current owner and is removed.">
              <Select value={customerId} onValueChange={setCustomerId} disabled={dest === undefined}>
                <SelectTrigger id={`${id}-c`} aria-label="New customer">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No customer</SelectItem>
                  {(customers ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id={`${id}-r`} label="Reason">
              <Textarea id={`${id}-r`} value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="e.g. The customer moved to another reseller" />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={dest === undefined || reason.trim().length < 3 || pending}
              onClick={async () => {
                const r = await run(() => esimsApi.transferEsim(e.id, { toResellerId: dest ?? null, customerId: customerId === "none" ? null : customerId, reason }), {
                  success: t("eSIM transferred"),
                  description: t("Now with {owner}.", { owner: dest ? (resellers?.find((x) => x.id === dest)?.name ?? t("the reseller")) : t("direct sales") }),
                });
                if (r.ok) onClose();
              }}
            >
              <ArrowRightLeft strokeWidth={1.5} />
              Transfer eSIM
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------- support tools

function LastChange({ c, empty = "Never changed" }: { c: SupportChange | null; empty?: string }) {
  const { t } = useI18n();
  if (!c) return <p className="text-small text-fg-3">{t(empty)}</p>;
  return (
    <p className="text-small text-fg-3" data-testid="last-change">
      {formatDateTime(c.at)}
      {c.by ? ` · ${c.by}` : ""} · {c.reason}
    </p>
  );
}

function ToolCard({ icon: Icon, title, current, children }: { icon: typeof Gauge; title: string; current: React.ReactNode; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3 rounded-control border border-border bg-surface-2/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-body font-semibold">
          <Icon className="size-4 text-fg-2" strokeWidth={1.5} />
          {t(title)}
        </h3>
        <span className="text-body">{current}</span>
      </div>
      {children}
    </div>
  );
}

/** Admin and staff: speed limit, mobile data on/off, SMS to the eSIM. Each shows its state and last change. */
export function SupportTools({ e }: { e: EsimDetail }) {
  const s = e.support!;
  const id = useId();
  const { run, pending } = useAction();
  const [speed, setSpeed] = useState(String(s.speedLimitKbps ?? "unlimited"));
  const [speedReason, setSpeedReason] = useState("");
  const [dataReason, setDataReason] = useState("");
  const [sender, setSender] = useState("Support");
  const [text, setText] = useState("");
  const sms = smsInfo(text);
  const eol = e.status === "END_OF_LIFE";
  const kbps = speed === "unlimited" ? null : Number(speed);
  const { t } = useI18n();
  return (
    <SectionCard title="Support tools" description="Admins and staff only. Changes go to the supplier at once and are recorded in the audit log with the reason.">
      <div className="grid gap-4 xl:grid-cols-2" data-testid="support-tools">
        <ToolCard icon={Gauge} title="Speed limit" current={<span data-testid="speed-current">{t(formatSpeed(s.speedLimitKbps))}</span>}>
          <LastChange c={s.speedChange} />
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <Field id={`${id}-s`} label="New limit">
              <Select value={speed} onValueChange={setSpeed}>
                <SelectTrigger id={`${id}-s`} aria-label="New speed limit">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SPEED_LIMITS.map((k) => (
                    <SelectItem key={String(k)} value={k === null ? "unlimited" : String(k)}>
                      {t(formatSpeed(k))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id={`${id}-sr`} label="Reason">
              <Input id={`${id}-sr`} value={speedReason} onChange={(ev) => setSpeedReason(ev.target.value)} placeholder="e.g. Customer asked to save data" />
            </Field>
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            disabled={eol || pending || speedReason.trim().length < 3 || kbps === s.speedLimitKbps}
            onClick={async () => {
              const r = await run(() => esimsApi.setSpeedLimit(e.id, { kbps, reason: speedReason }), { success: t("Speed limit set"), description: t(formatSpeed(kbps)) });
              if (r.ok) setSpeedReason("");
            }}
          >
            Set speed limit
          </Button>
        </ToolCard>

        <ToolCard
          icon={s.dataEnabled ? Signal : SignalZero}
          title="Mobile data"
          current={<span className={s.dataEnabled ? "text-accent" : "text-danger"} data-testid="data-current">{s.dataEnabled ? t("On") : t("Off")}</span>}
        >
          <LastChange c={s.dataChange} />
          <p className="text-small text-fg-2">{t("Turns data off or on for this eSIM without suspending it; packages stay as they are.")}</p>
          <Field id={`${id}-dr`} label="Reason">
            <Input id={`${id}-dr`} value={dataReason} onChange={(ev) => setDataReason(ev.target.value)} placeholder={s.dataEnabled ? "e.g. Unexpected usage, checking with the customer" : "e.g. Checked with the customer"} />
          </Field>
          <Button
            size="sm"
            variant={s.dataEnabled ? "destructive" : "secondary"}
            className="self-start"
            disabled={eol || pending || dataReason.trim().length < 3}
            onClick={async () => {
              const r = await run(() => esimsApi.setMobileData(e.id, { enabled: !s.dataEnabled, reason: dataReason }), { success: s.dataEnabled ? t("Mobile data turned off") : t("Mobile data turned on") });
              if (r.ok) setDataReason("");
            }}
          >
            {s.dataEnabled ? "Turn data off" : "Turn data on"}
          </Button>
        </ToolCard>

        <ToolCard icon={MessageSquare} title="Send SMS" current={null}>
          {s.lastSms ? (
            <p className="text-small text-fg-3" data-testid="last-sms">
              {t("Last sent {date}", { date: formatDateTime(s.lastSms.at) })}
              {s.lastSms.by ? ` · ${s.lastSms.by}` : ""} · {t("as {sender}", { sender: s.lastSms.sender })}: “{s.lastSms.text}”
            </p>
          ) : (
            <p className="text-small text-fg-3">{t("No SMS sent yet")}</p>
          )}
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <Field id={`${id}-from`} label="Sender name" hint="Up to 11 letters or digits" error={sender && !isValidSender(sender) ? "Letters, digits and spaces; at least one letter." : undefined}>
              <Input id={`${id}-from`} value={sender} maxLength={11} onChange={(ev) => setSender(ev.target.value)} />
            </Field>
            <Field
              id={`${id}-t`}
              label="Message"
              hint={`${sms.length}/${sms.limit}${sms.encoding === "unicode" ? ` · ${t("special characters or emoji: 70 per message")}` : ""}`}
              error={sms.over ? t("Too long for one message ({n} characters).", { n: sms.limit }) : undefined}
            >
              <Textarea id={`${id}-t`} value={text} onChange={(ev) => setText(ev.target.value)} placeholder="e.g. Your data package is ready. Restart your phone if it doesn't connect." />
            </Field>
          </div>
          {text.trim() ? (
            <div className="flex flex-col gap-1" aria-label={t("Preview")}>
              <span className="text-small text-fg-3">{t("Preview")}</span>
              <div className="max-w-sm self-start rounded-[14px] rounded-bl-[4px] bg-surface-3 px-3 py-2" data-testid="sms-preview">
                <p className="text-small font-medium text-fg-2">{sender || t("Sender")}</p>
                <p className="whitespace-pre-wrap break-words text-body">{text}</p>
              </div>
            </div>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            disabled={eol || pending || !text.trim() || sms.over || !isValidSender(sender)}
            onClick={async () => {
              const r = await run(() => esimsApi.sendSms(e.id, { sender, text }), { success: t("SMS sent") });
              if (r.ok) setText("");
            }}
          >
            Send SMS
          </Button>
        </ToolCard>
      </div>
    </SectionCard>
  );
}
