"use client";

import { Check, Languages } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LANGS, useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Picks the interface language (English / Italiano) and remembers it on this device. */
export function LanguageToggle() {
  const { lang, t, setLang } = useI18n();
  const short = LANGS.find((l) => l.code === lang)!.short;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("Change language")}
        title={t("Language")}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-2.5 text-small font-medium text-fg-2 outline-none transition-colors hover:border-border-strong hover:text-fg focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Languages className="size-4" strokeWidth={1.5} aria-hidden="true" />
        <span className="tabular">{short}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuLabel>{t("Language")}</DropdownMenuLabel>
        {LANGS.map((l) => (
          <DropdownMenuItem key={l.code} onSelect={() => setLang(l.code)} lang={l.locale}>
            <span className="w-6 text-[11px] font-semibold text-fg-3">{l.short}</span>
            <span className="flex-1">{l.label}</span>
            <Check aria-hidden="true" className={cn("size-4 text-primary", l.code !== lang && "invisible")} strokeWidth={2} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
