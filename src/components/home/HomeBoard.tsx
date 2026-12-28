"use client";

import { CameraIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import type { HomeData, Risk } from "@/lib/collect/home";
import { formatDateIST, formatINR, formatIST } from "@/lib/format";
import { BulkList, MemoryCard } from "./BulkList";
import { DecisionCard, LabelForm, LABELS } from "./DecisionCard";
import { post } from "./post";
import { useT } from "@/lib/i18n/client";

const RISK: Record<Risk, { label: string; tone: ChipTone }> = {
  low: { label: "Bharosemand", tone: "paid" },
  medium: { label: "Thoda risk", tone: "pending" },
  high: { label: "Risk zyada", tone: "blocked" },
  new: { label: "Naya", tone: "neutral" },
};
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);
const labelName = (id: string) => LABELS.find(([l]) => l === id)?.[1] ?? id;

/** GET /api/home, again every 10 s and whenever something was answered. */
export function useHome(): { data: HomeData | null; failed: boolean; refresh: () => void } {
  const [data, setData] = useState<HomeData | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(() => {
    void fetch("/api/home", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<HomeData>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [refresh]);
  return { data, failed, refresh };
}

function ReplyRow({ r, onDone }: { r: HomeData["replies"][number]; onDone: (message: string, ok: boolean) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <li className="border-b border-rule/70 px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">{r.client}</p>
        <Chip>{t(labelName(r.label))}{r.corrected ? t(", aapne theek kiya") : ""}</Chip>
      </div>
      <p className="mt-0.5 text-[13.5px] break-words text-ink-soft">&quot;{r.text.slice(0, 200)}&quot;</p>
      {open ? (
        <LabelForm
          busy={busy}
          initial={r.label}
          send={(a) => {
            setBusy(true);
            void post(`/api/replies/${encodeURIComponent(r.id)}`, a).then((x) => {
              setBusy(false);
              if (x.ok) setOpen(false);
              onDone(x.message, x.ok);
            });
          }}
        />
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="mt-1 text-[12.5px] font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Galat samjha?")}</button>
      )}
    </li>
  );
}

/** What is owed, what needs a decision, what is expected, and why Bahi did what it did. */
export function HomeBoard({ data, failed, refresh, clients, role }: { data: HomeData | null; failed: boolean; refresh: () => void; clients: { id: string; name: string }[]; role: "owner" | "staff" }) {
  const t = useT();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [listing, setListing] = useState(false);
  const done = (message: string, ok: boolean) => {
    toast.show({ tone: ok ? undefined : "error", title: message });
    refresh();
  };
  async function upload(f: File) {
    setReading(true);
    const form = new FormData();
    form.set("file", f);
    const r = await post("/api/drafts", form);
    setReading(false);
    done(r.message, r.ok);
  }

  if (!data) {
    return failed ? (
      <p className="text-sm text-ink-soft">{t("Vasooli ka hisaab abhi padh nahi paaye. Thodi der mein apne aap dobara dekhenge.")}</p>
    ) : (
      <div role="status" aria-label={t("Vasooli ka hisaab load ho raha hai")} className="space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  const maxAge = Math.max(1, ...data.overdue.map((a) => a.inr));
  return (
    <div className="space-y-6" data-testid="home-board">
      <dl className="grid grid-cols-2 gap-x-5 gap-y-4 border-y border-rule py-4 sm:grid-cols-3">
        <div>
          <dt className="text-[13px] font-semibold text-ink-soft">{t("Aana baaki")}</dt>
          <dd className="mt-1 font-serif text-[26px] leading-none font-medium tabular-nums text-ink">{formatINR(data.dueInr)}</dd>
        </div>
        <div>
          <dt className="text-[13px] font-semibold text-ink-soft">{t("Is mahine umeed")}</dt>
          <dd className="mt-1 font-serif text-[26px] leading-none font-medium tabular-nums text-paid-ink">{formatINR(data.expectedThisMonthInr)}</dd>
        </div>
        <div>
          <dt className="text-[13px] font-semibold text-ink-soft">{t("Aaj ke wade")}</dt>
          <dd className="mt-1 text-[14px] text-ink">{data.promisesToday.length ? data.promisesToday.map((p) => `${p.client} ${formatINR(p.leftInr)}${p.followUpToday ? t(" (kal ka, aaj follow-up)") : ""}`).join(", ") : t("Koi nahi")}</dd>
        </div>
      </dl>

      {data.bulk ? <BulkList key={data.bulk.id} plan={data.bulk} role={role} onDone={done} /> : null}

      <Card labelledBy="decide-title">
        <CardHeader
          id="decide-title"
          title={t("Aapke faisle{v1}", { v1: data.decisions.length ? ` (${data.decisions.length})` : "" })}
          hint={role === "owner" ? t("In par Bahi aapki haan ke bina kuch nahi karta.") : t("Inka faisla owner karte hain.")}
          action={
            <>
              <input ref={file} type="file" accept="image/*,audio/*" className="hidden" aria-label={t("Bill photo ya voice note")} onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void upload(f);
              }} />
              <Button size="sm" disabled={reading} onClick={() => file.current?.click()}>
                <CameraIcon size={15} aria-hidden />
                {reading ? t("Padh raha hoon") : t("Photo ya voice note")}
              </Button>
            </>
          }
        />
        {data.decisions.length ? (
          <ul>{data.decisions.map((d) => <DecisionCard role={role} key={d.id} d={d} clients={clients} onDone={done} />)}</ul>
        ) : (
          <p className="px-4 py-4 text-sm text-ink-soft">{t("Abhi koi faisla baaki nahi.")}</p>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card labelledBy="age-title">
          <CardHeader id="age-title" title={t("Kitna late")} hint={t("Due date nikle hue bill, kitne din se.")} action={data.overdue.some((a) => a.count) && !data.bulk ? <Button size="sm" disabled={listing} onClick={() => { setListing(true); void post("/api/bulk", {}).then((r) => { setListing(false); done(r.message, r.ok); }); }}>{t("Sabko yaad dilao")}</Button> : undefined} />
          <ul className="px-4 py-2">
            {data.overdue.map((a) => (
              <li key={a.label} className="py-2">
                <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                  <span className="text-ink-soft">{t(a.label)}</span>
                  <span className="num font-semibold text-ink">{formatINR(a.inr)}{a.count ? <span className="ml-1.5 font-normal text-ink-faint-text">{t("{n} bill", { n: a.count })}</span> : null}</span>
                </div>
                <div aria-hidden className="mt-1.5 h-1.5 rounded-full bg-paper-sunk">
                  <div className="h-full rounded-full bg-blocked" style={{ width: `${(a.inr / maxAge) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card labelledBy="expect-title">
          <CardHeader id="expect-title" title={t("Kab aayega")} hint={t("Purane payment se andaaza, wajah ke saath.")} />
          {data.bills.length ? (
            <ul>
              {data.bills.slice(0, 8).map((b) => (
                <li key={b.invoiceId} className="border-b border-rule/70 px-4 py-2.5 last:border-b-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-semibold text-ink">{b.client} <span className="num font-normal">{formatINR(b.leftInr)}</span></p>
                    <Chip tone={RISK[b.risk].tone}>{t(RISK[b.risk].label)}</Chip>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-ink-soft">
                    <span className="num">{b.expectedOn ? day(b.expectedOn) : t("Tareekh nahi")}</span>: {t(b.reason)}.{" "}
                    <Link href={`/notice/${b.invoiceId}`} className="font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Notice")}</Link>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-sm text-ink-soft">{t("Koi khula bill nahi.")}</p>
          )}
        </Card>
      </div>

      <MemoryCard rows={data.memory} />

      {data.paused.length ? (
        <Card labelledBy="paused-title">
          <CardHeader id="paused-title" title={t("Ruke hue reminder")} />
          <ul>
            {data.paused.map((p) => (
              <li key={p.invoiceId} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule/70 px-4 py-2.5 last:border-b-0">
                <p className="text-[13.5px] text-ink"><span className="font-semibold">{p.client}</span> <span className="num text-ink-faint-text">{p.invoiceId}</span>: {t(p.why)}</p>
                <Button size="sm" variant="ghost" onClick={() => void post("/api/collections", { do: "resume", invoiceId: p.invoiceId }).then((r) => done(r.message, r.ok))}>{t("Chalu karo")}</Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card labelledBy="why-title">
          <CardHeader id="why-title" title={t("Bahi ne kya kiya, aur kyun")} />
          {data.why.length ? (
            <ul>
              {data.why.map((a) => (
                <li key={a.id} className="border-b border-rule/70 px-4 py-2.5 last:border-b-0">
                  <p className="text-sm font-semibold break-words text-ink">{t(a.what)}</p>
                  <p className="mt-0.5 text-[12.5px] break-words text-ink-soft"><span className="font-semibold">{t("Kyun?")}</span> {t(a.trigger)}. {t(a.rule)}. {t(a.result)}.</p>
                  <p className="num mt-0.5 text-[11.5px] text-ink-faint-text">{formatIST(a.at)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-sm text-ink-soft">{t("Abhi tak kuch nahi kiya.")}</p>
          )}
        </Card>
        <Card labelledBy="replies-title">
          <CardHeader id="replies-title" title={t("Customer ke jawab")} hint={t("Galat samjha ho to theek karein. Bahi isi se seekhega.")} />
          {data.replies.length ? <ul>{data.replies.map((r) => <ReplyRow key={r.id} r={r} onDone={done} />)}</ul> : <p className="px-4 py-4 text-sm text-ink-soft">{t("Abhi koi jawab nahi aaya.")}</p>}
        </Card>
      </div>
    </div>
  );
}
