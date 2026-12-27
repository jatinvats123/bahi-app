import type { Metadata } from "next";
import { BooksTools } from "@/components/books/BooksTools";
import { LedgerTable } from "@/components/ledger/LedgerTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshButton } from "@/components/ui/RefreshButton";
import { shopPage } from "@/lib/auth/session";
import { getPublicConfig } from "@/lib/config";
import { getLedger } from "@/lib/data";
import { formatDateIST, formatINR, istDateKey } from "@/lib/format";
import { summarizeHisaab } from "@/lib/ledger";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Ledger" };

function Figure({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div>
      <dt className="text-[13px] font-semibold text-ink-soft">{label}</dt>
      <dd className={`mt-1 font-serif text-[30px] leading-none font-medium tracking-tight tabular-nums ${tone}`}>{value}</dd>
    </div>
  );
}

export default function LedgerPage() {
  return shopPage(async () => {
    const t = await getT();
    const now = new Date();
    const config = getPublicConfig();
    const ledger = await getLedger(now);
    const hisaab = summarizeHisaab(ledger.invoices, now);

    return (
      <div className="pb-16">
        <PageHeader
          title={t("Ledger")}
          lead={t("{businessName} ka khata. Paisa tabhi \"paid\" hota hai jab Razorpay ka verified webhook aaye ya aap khud batayein.", { businessName: config.businessName })}
          margin={<span className="num text-[11px] text-ink-faint-text">{formatDateIST(now)}</span>}
        />

        <div className="after-margin max-w-[1180px]">
          {ledger.source === "unavailable" ? (
            <div className="paper-card px-5 py-6">
              <p className="font-serif text-lg text-ink">{t("Ledger padh nahi paaye.")}</p>
              <p className="mt-1 text-sm text-ink-soft">
                {t("Database abhi jawab nahi de raha. Thodi der baad dobara koshish karein.")}
              </p>
              {ledger.problem ? <p className="num mt-2 text-[12px] break-words text-ink-faint-text">{ledger.problem}</p> : null}
              <RefreshButton />
            </div>
          ) : (
            <>
              <dl className="mb-8 grid grid-cols-1 gap-5 border-y border-rule py-5 sm:grid-cols-3">
                <Figure label={t("Aana baaki")} value={formatINR(hisaab.toReceive)} tone="text-ink" />
                <Figure label={t("Late")} value={formatINR(hisaab.overdue)} tone="text-blocked-ink" />
                <Figure label={t("Aaj aaya")} value={formatINR(hisaab.receivedToday)} tone="text-paid-ink" />
              </dl>
              <BooksTools />
              <LedgerTable invoices={ledger.invoices} today={istDateKey(now)} />
            </>
          )}
        </div>
      </div>
    );
  });
}
