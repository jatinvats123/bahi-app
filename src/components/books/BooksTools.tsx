"use client";

import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { useT } from "@/lib/i18n/client";
import { AddCustomer } from "./AddCustomer";
import { ImportBox } from "./ImportBox";

const FILES = [
  { kind: "invoices", label: "Bill (CSV)" },
  { kind: "customers", label: "Customer (CSV)" },
  { kind: "tally", label: "Tally (XML)" },
];

/** Add, import and export, folded away above the ledger. */
export function BooksTools() {
  const t = useT();
  const router = useRouter();
  const done = () => router.refresh();
  const summary = "cursor-pointer px-4 py-3.5 text-[14.5px] font-semibold text-ink";
  return (
    <Card as="div" className="mb-8">
      <details className="border-b border-rule/70">
        <summary className={summary}>{t("Naya customer jodein")}</summary>
        <div className="px-4 pb-5"><AddCustomer onDone={done} /></div>
      </details>
      <details className="border-b border-rule/70">
        <summary className={summary}>{t("CSV ya Excel se laayein")}</summary>
        <div className="px-4 pb-5"><ImportBox onDone={done} /></div>
      </details>
      <details>
        <summary className={summary}>{t("Export karein")}</summary>
        <div className="px-4 pb-5">
          <div className="flex flex-wrap gap-2">
            {FILES.map((f) => (
              <a key={f.kind} href={`/api/export?kind=${f.kind}`} download className="inline-flex h-10 items-center gap-2 rounded-bahi border border-rule bg-paper-raised px-4 text-sm font-semibold text-ink hover:border-ink-faint">
                <DownloadSimpleIcon size={16} weight="bold" aria-hidden />
                {t(f.label)}
              </a>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-ink-soft">{t("Tally mein: Gateway of Tally, Import, phir ye file. GST alag nahi likha hota, isliye import ke baad apne CA se dekh lein.")}</p>
        </div>
      </details>
    </Card>
  );
}
