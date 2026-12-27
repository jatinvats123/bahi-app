"use client";

import { useRouter } from "next/navigation";
import { useLang, useT } from "@/lib/i18n/client";
import { LANG_COOKIE, LANGS } from "@/lib/i18n/core";

/** Interface language, kept in a cookie so the server renders it too. */
export function LanguagePicker({ onCloth = false }: { onCloth?: boolean }) {
  const lang = useLang();
  const t = useT();
  const router = useRouter();
  return (
    <div role="radiogroup" aria-label={t("Bhasha")} className={`inline-flex max-w-full flex-wrap rounded-bahi border p-1 ${onCloth ? "border-cloth-stitch/50" : "border-rule bg-paper"}`}>
      {LANGS.map((l) => {
        const on = l.id === lang;
        return (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={on}
            lang={l.html}
            onClick={() => {
              document.cookie = `${LANG_COOKIE}=${l.id}; path=/; max-age=31536000; samesite=lax`;
              router.refresh();
            }}
            className={`inline-flex h-9 items-center rounded-[4px] px-2.5 text-[13px] sm:px-3 font-semibold ${on ? (onCloth ? "bg-cloth-ink/15 text-cloth-ink" : "bg-ink text-paper") : onCloth ? "text-cloth-ink-soft hover:text-cloth-ink" : "text-ink-soft hover:text-ink"}`}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}
