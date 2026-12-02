"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CopyButton } from "@/components/platform/fields";
import { useI18n } from "@/lib/i18n";
import type { TemplateSaveResult } from "@/lib/platform/types";

/**
 * Templates made by hand (Settings → OCS portal): after a change, the values
 * to enter in the OCS portal (Prepaid package management), then "Sync from OCS".
 */
export function TemplateOcsValues({ result, onClose }: { result: Extract<TemplateSaveResult, { kind: "ocs_portal" }> | null; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={!!result} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[calc(100dvh-3rem)] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Change {name} in the OCS portal", { name: result?.templateName ?? "" })}</DialogTitle>
          <DialogDescription>Enter these values in the OCS portal (Prepaid package management), then press Sync from OCS. Our own settings are already saved.</DialogDescription>
        </DialogHeader>
        <dl className="mt-3 flex min-h-0 flex-col divide-y divide-border overflow-y-auto rounded-control border border-border" data-testid="ocs-values">
          {(result?.values ?? []).map((x) => (
            <div key={x.label} className="flex items-center justify-between gap-3 px-3 py-2">
              <dt className="text-small text-fg-3">{t(x.label)}</dt>
              <dd className="flex min-w-0 items-center gap-2 text-right text-body">
                <span className="truncate">{x.value}</span>
                <CopyButton value={x.value} label={t("Copy {name}", { name: x.label })} />
              </dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
