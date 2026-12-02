"use client";

import { useState } from "react";
import { Bell, Mail } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { DataTable, type Column } from "./data-table";
import { FilterSelect, SearchInput } from "./fields";
import { StatusChip } from "./status-chip";
import { useResource } from "@/hooks/use-resource";
import { creditNotificationsApi } from "@/lib/api/credit-notifications";
import { useI18n } from "@/lib/i18n";
import { formatDateTime } from "@/lib/platform/dates";
import { formatMoney } from "@/lib/platform/money";
import { DELIVERY_STATUS, NOTIFY_LEVEL_STATUS } from "@/lib/platform/status";
import type { DeliveryStatus, LogLevel, SentNotification } from "@/lib/platform/types";

const LEVELS: LogLevel[] = ["low", "critical", "stopped", "resumed", "personal", "summary"];
const STATUSES: DeliveryStatus[] = ["delivered", "read", "sent", "queued", "bounced", "failed"];
const KIND_LABEL = { owner: "Owner", assistant: "Assistant", extra: "Extra address", staff: "Admin or staff" } as const;

/**
 * "Sent notifications": every credit notification on every channel — time,
 * level, recipients, channel and delivery status. Admins see all resellers
 * (or one, on the reseller page); the reseller side sees its own, without our
 * admins' addresses. A row opens the message and each recipient's status.
 */
export function SentNotificationsTable({ resellerId, showReseller = false, resellerSide = false }: { resellerId?: string; showReseller?: boolean; resellerSide?: boolean }) {
  const { t, relative } = useI18n();
  const [q, setQ] = useState("");
  const [level, setLevel] = useState<LogLevel | null>(null);
  const [channel, setChannel] = useState<"email" | "in_app" | null>(null);
  const [status, setStatus] = useState<DeliveryStatus | null>(null);
  const [open, setOpen] = useState<SentNotification | null>(null);
  const { data, loading, error } = useResource(() => creditNotificationsApi.listSentNotifications({ resellerId, level, channel, status, q }), ["sent-notifications", resellerId, level, channel, status, q]);

  const columns: Column<SentNotification>[] = [
    {
      id: "at",
      header: "Sent",
      cell: (n) => (
        <span className="flex flex-col" title={formatDateTime(n.at)}>
          <span>{relative(n.at, new Date())}</span>
          <span className="text-small text-fg-3">{formatDateTime(n.at)}</span>
        </span>
      ),
      sortValue: (n) => n.at,
      hideable: false,
    },
    ...(showReseller ? [{ id: "reseller", header: "Reseller", cell: (n: SentNotification) => <span className="font-medium">{n.resellerName}</span>, sortValue: (n: SentNotification) => n.resellerName }] : []),
    {
      id: "level",
      header: "Level",
      cell: (n) => (
        <span className="flex flex-col items-start gap-0.5">
          <StatusChip status={NOTIFY_LEVEL_STATUS[n.level]} />
          {n.reminder ? <span className="text-small text-fg-3">{t("Reminder")}</span> : null}
        </span>
      ),
      sortValue: (n) => LEVELS.indexOf(n.level),
    },
    {
      id: "recipients",
      header: "Recipients",
      cell: (n) => {
        const first = n.recipients[0]!;
        return (
          <span className="flex max-w-72 flex-col" title={n.recipients.map((r) => r.address).join(", ")}>
            <span className="truncate">{first.name ?? first.address}</span>
            <span className="truncate text-small text-fg-3">{n.recipients.length > 1 ? t("and {n} more", { n: n.recipients.length - 1 }) : n.channel === "email" ? first.address : t(KIND_LABEL[first.kind])}</span>
          </span>
        );
      },
      sortValue: (n) => n.recipients.length,
    },
    {
      id: "channel",
      header: "Channel",
      cell: (n) => (
        <span className="inline-flex items-center gap-1.5 text-fg-2">
          {n.channel === "email" ? <Mail className="size-4" strokeWidth={1.5} /> : <Bell className="size-4" strokeWidth={1.5} />}
          {t(n.channel === "email" ? "Email" : "In-app")}
        </span>
      ),
      sortValue: (n) => n.channel,
    },
    { id: "subject", header: "Subject", cell: (n) => <span className="block max-w-80 truncate text-fg-2">{n.subject}</span>, defaultHidden: true },
    { id: "credit", header: "Credit then", align: "right", cell: (n) => <span className="tabular">{formatMoney(n.credit)}</span>, sortValue: (n) => Number(n.credit), defaultHidden: true },
    { id: "status", header: "Delivery", cell: (n) => <StatusChip status={DELIVERY_STATUS[n.status]} />, sortValue: (n) => STATUSES.indexOf(n.status) },
  ];

  return (
    <>
      <DataTable
        rows={data}
        loading={loading}
        error={error}
        columns={columns}
        rowKey={(n) => n.id}
        onRowClick={setOpen}
        defaultSort={{ id: "at", desc: true }}
        caption="Sent notifications"
        toolbar={
          <>
            <SearchInput value={q} onChange={setQ} placeholder={showReseller ? "Search reseller, subject or recipient" : "Search subject or recipient"} />
            <FilterSelect label="Level" value={level} onChange={setLevel} all="All levels" options={LEVELS.filter((l) => !(resellerSide && l === "summary")).map((l) => ({ value: l, label: NOTIFY_LEVEL_STATUS[l].label }))} className="sm:w-40" />
            <FilterSelect label="Channel" value={channel} onChange={setChannel} all="All channels" options={[{ value: "email", label: "Email" }, { value: "in_app", label: "In-app" }]} className="sm:w-36" />
            <FilterSelect label="Delivery" value={status} onChange={setStatus} all="Any delivery" options={STATUSES.map((s) => ({ value: s, label: DELIVERY_STATUS[s].label }))} className="sm:w-40" />
          </>
        }
        empty={{ title: "Nothing sent", description: "Credit notifications appear here when a wallet reaches Low, Critical or Stopped, and when it resumes.", illustration: "signal" }}
      />
      <SentNotificationSheet n={open} onOpenChange={(o) => !o && setOpen(null)} />
    </>
  );
}

function SentNotificationSheet({ n, onOpenChange }: { n: SentNotification | null; onOpenChange: (o: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Sheet open={!!n} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(560px,96vw)] overflow-y-auto">
        {n ? (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2 pr-8">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={NOTIFY_LEVEL_STATUS[n.level]} />
                {n.reminder ? <StatusChip status={{ label: "Reminder", tone: "neutral" }} /> : null}
                <StatusChip status={DELIVERY_STATUS[n.status]} />
              </div>
              <SheetTitle>{n.subject}</SheetTitle>
              <SheetDescription>
                {t("{channel} · {when} · {name} · credit then {credit}", { channel: t(n.channel === "email" ? "Email" : "In-app"), when: formatDateTime(n.at), name: n.resellerName, credit: formatMoney(n.credit) })}
              </SheetDescription>
            </div>
            <section className="rounded-card border border-border bg-surface-1/60 p-4">
              <h3 className="mb-2 text-small font-medium text-fg-3">{t(n.channel === "email" ? "Email as sent" : "Notification as shown")}</h3>
              <p className="whitespace-pre-line text-body">{n.channel === "email" ? n.body : n.subject}</p>
            </section>
            <section>
              <h3 className="mb-2 text-body font-semibold">{t("Recipients")}</h3>
              <ul className="divide-y divide-border rounded-card border border-border">
                {n.recipients.map((r) => (
                  <li key={`${r.kind}-${r.address}`} className="flex items-start justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="block truncate">{r.name ?? r.address}</span>
                      <span className="block truncate text-small text-fg-3">
                        {t(KIND_LABEL[r.kind])}
                        {r.name ? ` · ${r.address}` : ""}
                      </span>
                      {r.error ? <span className="block text-small text-danger">{r.error}</span> : null}
                      {r.status === "queued" ? <span className="block text-small text-fg-3">{t("Goes out in the daily summary at 08:00")}</span> : null}
                    </span>
                    <StatusChip status={DELIVERY_STATUS[r.status]} />
                  </li>
                ))}
              </ul>
            </section>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
