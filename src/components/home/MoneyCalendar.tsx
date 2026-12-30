"use client";

import type { ExpectedBill, HomeData } from "@/lib/collect/home";
import { formatDateIST, formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

const DAYS = 8;
const PX = 190;
const add = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

interface Column {
  key: string;
  label: string;
  bills: ExpectedBill[];
  tone: "day" | "none";
}

/** Which day the money should come: promises in full pink, Bahi's own estimates pale, bills without a date apart. */
export function MoneyCalendar({ data }: { data: HomeData }) {
  const t = useT();
  if (!data.bills.length) return null;
  const last = add(data.today, DAYS - 1);
  const columns: Column[] = Array.from({ length: DAYS }, (_, i) => add(data.today, i)).map((key, i) => ({ key, label: i ? day(key) : t("Aaj"), bills: data.bills.filter((b) => b.expectedOn === key), tone: "day" }));
  const later = data.bills.filter((b) => b.expectedOn && b.expectedOn > last);
  const none = data.bills.filter((b) => !b.expectedOn);
  if (later.length) columns.push({ key: "later", label: t("Baad mein"), bills: later, tone: "day" });
  if (none.length) columns.push({ key: "none", label: t("Tareekh nahi"), bills: none, tone: "none" });
  const top = Math.max(...columns.map((c) => c.bills.reduce((s, b) => s + b.leftInr, 0)));
  const colour = (b: ExpectedBill) => (!b.expectedOn ? "bg-pending/25" : b.promised ? "bg-bahi-fill text-on-bahi" : "bg-bahi/15");
  const note = (b: ExpectedBill) => (!b.expectedOn ? null : b.promised ? t("Wada") : t("Andaaza"));

  return (
    <section className="@container" aria-labelledby="calendar-title" data-testid="money-calendar">
      <h2 id="calendar-title" className="text-[24px] leading-tight font-bold text-ink">{t("Paisa kis din aayega")}</h2>
      {/* With room: one column a day, height follows the amount. Days without money are narrow, so names and amounts fit. */}
      <ol className="mt-4 hidden gap-2 overflow-x-auto @lg:grid" style={{ gridTemplateColumns: columns.map((c) => (c.bills.length ? "minmax(92px, 1.8fr)" : "minmax(46px, 1fr)")).join(" ") }}>
        {columns.map((c) => (
          <li key={c.key} className="flex min-w-0 flex-col justify-end" style={{ minHeight: PX + 60 }}>
            {c.bills.map((b) => (
              <div key={b.invoiceId} className={`mt-1 min-w-0 rounded-[10px] px-2 py-2 ${colour(b)}`} style={{ minHeight: Math.max(70, (b.leftInr / top) * PX) }}>
                <p className="text-[12.5px] leading-tight break-words">{b.client}</p>
                <p className="mt-0.5 font-serif text-[16.5px] leading-tight font-bold tracking-tight">{formatINR(b.leftInr)}</p>
                {note(b) ? <p className="text-[12.5px]">{note(b)}</p> : null}
              </div>
            ))}
            <p className={`mt-1.5 border-t-[3px] border-ink pt-1.5 text-[13px] ${c.key === data.today ? "font-bold text-ink" : "text-ink-soft"}`}>{c.label}</p>
          </li>
        ))}
      </ol>
      {/* Narrow: only the days with money. */}
      <ol className="mt-3 space-y-2 @lg:hidden">
        {columns.flatMap((c) =>
          c.bills.map((b) => (
            <li key={b.invoiceId} className={`flex items-center justify-between gap-3 rounded-bahi px-3.5 py-3 ${colour(b)}`}>
              <div className="min-w-0">
                <p className="text-[13px]">{[c.key === "later" ? day(b.expectedOn!) : c.label, note(b)].filter(Boolean).join(", ")}</p>
                <p className="truncate text-[15px] font-semibold">{b.client}</p>
              </div>
              <p className="shrink-0 font-serif text-[21px] font-bold">{formatINR(b.leftInr)}</p>
            </li>
          )),
        )}
      </ol>
    </section>
  );
}
