"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { CopyId } from "@/components/ui/CopyId";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useT } from "@/lib/i18n/client";

/** Name on invoices and the shop's Slack channels. */
export function BusinessCard({ name, slackOps, slackApprovals, fixedSlack, canChange }: { name: string; slackOps: string; slackApprovals: string; fixedSlack: boolean; canChange: boolean }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [v, setV] = useState({ name, slackOps, slackApprovals });
  return (
    <Card labelledBy="biz-title">
      <CardHeader id="biz-title" title={t("Business")} hint={t("Yahi naam invoice aur reminder par jaata hai.")} />
      <form className="space-y-4 px-4 py-4" onSubmit={(e) => { e.preventDefault(); void post("/api/shop", { do: "details", ...v }).then((r) => { toast.show({ tone: r.ok ? undefined : "error", title: r.message }); router.refresh(); }); }}>
        <Field label={t("Business ka naam")} disabled={!canChange} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        {fixedSlack ? null : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Slack: khabar")} disabled={!canChange} value={v.slackOps} onChange={(e) => setV({ ...v, slackOps: e.target.value })} />
            <Field label={t("Slack: approval")} disabled={!canChange} value={v.slackApprovals} onChange={(e) => setV({ ...v, slackApprovals: e.target.value })} />
          </div>
        )}
        {canChange ? <Button type="submit" disabled={v.name.trim().length < 2}>{t("Save karein")}</Button> : null}
      </form>
    </Card>
  );
}

export function PeopleCard({ people, me, canChange }: { people: { userId: string; name: string; email: string; role: "owner" | "staff" }[]; me: string; canChange: boolean }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [link, setLink] = useState<string | null>(null);
  return (
    <Card labelledBy="people-title">
      <CardHeader id="people-title" title={t("Log")} hint={t("Staff kaam de sakte hain. Approval, refund aur seema sirf owner ke haath mein.")} />
      <ul>
        {people.map((p) => (
          <li key={p.userId} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule/70 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[14.5px] font-semibold text-ink">{p.name}{p.userId === me ? ` (${t("aap")})` : ""}</p>
              <p className="text-[13px] break-all text-ink-soft">{p.email}</p>
            </div>
            <span className="flex items-center gap-2">
              <Chip tone={p.role === "owner" ? "zari" : "neutral"}>{p.role === "owner" ? t("Owner") : t("Staff")}</Chip>
              {canChange && p.role === "staff" ? <Button size="sm" onClick={() => void post("/api/people", { do: "remove", userId: p.userId }).then((r) => { toast.show({ title: r.message, tone: r.ok ? undefined : "error" }); router.refresh(); })}>{t("Hata do")}</Button> : null}
            </span>
          </li>
        ))}
      </ul>
      {canChange ? (
        <div className="px-4 py-4">
          <Button onClick={() => void post<{ url: string }>("/api/people", { do: "invite" }).then((r) => (r.ok && r.url ? setLink(r.url) : toast.show({ tone: "error", title: r.message })))}>{t("Staff ko bulayein")}</Button>
          {link ? <p className="num mt-3 text-[13px] break-all text-ink" role="status">{link} <CopyId value={link} /><span className="mt-1 block font-sans text-ink-soft">{t("Link 7 din chalega, ek baar.")}</span></p> : null}
        </div>
      ) : null}
    </Card>
  );
}

/** Off unless the owner says yes. Nothing is shared before that, and never a name, number or amount. */
export function TrainingConsent({ on, canChange }: { on: boolean; canChange: boolean }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  return (
    <Card labelledBy="learn-title">
      <CardHeader id="learn-title" title={t("Bahi ko seekhne dein")} />
      <label className="flex items-start gap-3 px-4 py-4 text-[14px] text-ink">
        <input type="checkbox" className="mt-1 size-4" checked={on} disabled={!canChange} onChange={(e) => void post("/api/training", { on: e.target.checked }).then((r) => { toast.show({ tone: r.ok ? undefined : "error", title: r.message }); router.refresh(); })} />
        <span>
          {t("Jo jawab aapne theek kiye, unse Bahi ka model seekh sakta hai.")}
          <span className="mt-1 block text-[13px] text-ink-soft">{t("Naam, number, email aur amount pehle badal diye jaate hain. Band karte hi aage ke liye ruk jaata hai.")}</span>
        </span>
      </label>
    </Card>
  );
}
