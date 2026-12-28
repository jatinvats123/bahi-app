"use client";

import { EnvelopeSimpleIcon, TelegramLogoIcon, WhatsappLogoIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import type { HomeData } from "@/lib/collect/home";
import { formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { post } from "./post";

const CHANNEL = { telegram: [TelegramLogoIcon, "Telegram"], whatsapp: [WhatsappLogoIcon, "WhatsApp"], email: [EnvelopeSimpleIcon, "Email"] } as const;

type Plan = NonNullable<HomeData["bulk"]>;

/** "What if": who would hear from Bahi, in which words, and who would not. The owner takes names off, then says yes. */
export function BulkList({ plan, role, onDone }: { plan: Plan; role: "owner" | "staff"; onDone: (message: string, ok: boolean) => void }) {
  const t = useT();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const send = plan.items.filter((i) => i.what === "send");
  const chosen = send.filter((i) => !off.has(i.invoiceId));
  const rest = [
    { title: t("Inko nahi jayega"), items: plan.items.filter((i) => i.what === "blocked") },
    { title: t("Inke liye alag haan chahiye"), items: plan.items.filter((i) => i.what === "approval") },
  ].filter((g) => g.items.length);
  async function go(body: unknown) {
    setBusy(true);
    const r = await post(`/api/bulk/${plan.id}`, body);
    setBusy(false);
    onDone(r.message, r.ok);
  }
  return (
    <Card labelledBy="bulk-title" className="border-pending/60">
      <CardHeader id="bulk-title" title={t("Bhejne se pehle dekh lein")} hint={t("Abhi kuch nahi bheja. Jise nahi bhejna use hata dein.")} />
      {send.length ? (
        <ul data-testid="bulk-send">
          {send.map((i) => {
            const on = !off.has(i.invoiceId);
            const [Icon, channel] = CHANNEL[i.channel ?? "email"];
            return (
              <li key={i.invoiceId} className="border-b border-rule/70 px-4 py-3">
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 size-[18px] shrink-0 accent-[var(--bahi)]" checked={on} disabled={busy || role !== "owner"} onChange={() => setOff((s) => { const n = new Set(s); if (!n.delete(i.invoiceId)) n.add(i.invoiceId); return n; })} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className={`text-[15px] font-semibold ${on ? "text-ink" : "text-ink-soft line-through"}`}>{i.client}</span>
                      <span className="num text-[14px] text-ink">{formatINR(i.amountInr)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-soft"><Icon size={15} aria-hidden /> {channel}. {t(i.reason)}</span>
                  </span>
                </label>
                <details className="mt-1.5 pl-[30px]">
                  <summary className="cursor-pointer text-[13px] font-semibold text-bahi-ink">{t("Message padhein")}</summary>
                  <p className="mt-1.5 border-l-2 border-rule pl-3 text-[13.5px] break-words whitespace-pre-line text-ink">{i.text}</p>
                </details>
              </li>
            );
          })}
        </ul>
      ) : <p className="border-b border-rule/70 px-4 py-4 text-sm text-ink-soft">{t("Abhi kisi ko reminder nahi ja sakta.")}</p>}
      {rest.map((g) => (
        <div key={g.title} className="border-b border-rule/70 px-4 py-3">
          <h3 className="text-[13.5px] font-semibold text-ink">{g.title}</h3>
          <ul className="mt-1 space-y-1">
            {g.items.map((i) => <li key={i.invoiceId} className="text-[13.5px] text-ink-soft"><span className="text-ink">{i.client}</span> <span className="num">{formatINR(i.amountInr)}</span>: {t(i.reason)}</li>)}
          </ul>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 px-4 py-4">
        {role === "owner" ? (
          <>
            {send.length ? <Button variant="primary" disabled={busy || !chosen.length} onClick={() => void go({ include: chosen.map((i) => i.invoiceId) })}>{t("Haan, {n} ko bhejo", { n: chosen.length })}</Button> : null}
            <Button disabled={busy} onClick={() => void go({ drop: true })}>{t("Rehne do")}</Button>
            {send.length ? <span className="text-[13px] text-ink-soft">{t("Jayega: {when}", { when: plan.sendsAt })}</span> : null}
          </>
        ) : <p className="text-[13.5px] text-ink-soft">{t("Owner ke faisle ka intezaar.")}</p>}
      </div>
    </Card>
  );
}

const LANGUAGE = { hinglish: "Hinglish", english: "English", hindi: "Hindi" } as const;

/** What Bahi remembers about each customer who owes money, and what it does with it. */
export function MemoryCard({ rows }: { rows: HomeData["memory"] }) {
  const t = useT();
  if (!rows.length) return null;
  return (
    <Card labelledBy="memory-title">
      <CardHeader id="memory-title" title={t("Bahi ko yaad hai")} hint={t("Wade, aadat aur bhasha. Reminder ka samay aur shabd isi se chunte hain.")} />
      <ul className="grid grid-cols-1 md:grid-cols-2">
        {rows.map((m) => (
          <li key={m.customerId} className="border-b border-rule/70 px-4 py-3" data-memory={m.customerId}>
            <p className="text-[15px] font-semibold text-ink">{m.client}</p>
            <p className="mt-0.5 text-[13.5px] text-ink">
              {m.promises ? t("{n} wade: {kept} nibhaye, {broken} toote", { n: m.promises, kept: m.kept, broken: m.brokenPromises }) : t("Abhi koi wada nahi")}
              {m.paid ? `. ${m.avgLate ? t("Aam taur par {n} din late", { n: m.avgLate }) : t("Time par dete hain")}` : ""}
            </p>
            <p className="mt-0.5 text-[13px] text-ink-soft">{LANGUAGE[m.language]}{m.channel ? `, ${CHANNEL[m.channel][1]}` : ""}. <span className="font-semibold">{t("Kyun?")}</span> {t(m.why)}.</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
