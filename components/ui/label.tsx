"use client";

import { useI18n } from "@/lib/i18n";
import * as React from "react";
import { Label as LabelPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

function Label({ className, children, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
  const { tn } = useI18n();
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn("text-small font-medium text-fg-2 select-none peer-disabled:opacity-50", className)}
      {...props}
    >
      {tn(children)}
    </LabelPrimitive.Root>
  );
}

/** Label + control + optional hint/error, with ids wired for accessibility. */
function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: string;
  hint?: string;
  error?: string;
  id: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-small text-danger">
          {t(error)}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-small text-fg-3">
          {t(hint)}
        </p>
      ) : null}
    </div>
  );
}

export { Label, Field };
