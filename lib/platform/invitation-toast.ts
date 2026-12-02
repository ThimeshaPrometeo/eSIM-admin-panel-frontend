"use client";

import { toast } from "sonner";
import { tr } from "@/lib/i18n/translate";
import { formatDateTime } from "./dates";
import type { Invitation } from "./types";

/** "Invitation sent" (decided 2026-11-23). Demo mode adds "Open invitation", since no email is sent. */
export function invitationToast(inv: Invitation, title = tr("Invitation sent to {email}", { email: inv.sentTo })) {
  toast.success(title, {
    description: tr("They set a password, then two-factor. The link works until {date}.", { date: formatDateTime(inv.expiresAt) }),
    duration: 12000,
    action: inv.demoLink ? { label: tr("Open invitation"), onClick: () => window.location.assign(inv.demoLink!) } : undefined,
  });
}
