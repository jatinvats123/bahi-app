"use client";

import { useRouter } from "next/navigation";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import type { SlotView } from "@/lib/collect/learning";
import { formatDateIST } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

const PLACE = { first: "Sabse pehle poochte hain", backup: "Jab AI jawab na de" } as const;
const BEFORE = { first: "Bada AI model", backup: "Pakke niyam" } as const;

/** Which reply model answers where, how good it was on the same 150 replies, and the way back. */
export function ReplyModelCard({ slots, canChange }: { slots: SlotView[]; canChange: boolean }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  return (
    <Card labelledBy="model-title">
      <CardHeader id="model-title" title={t("Jawab samajhne wala model")} hint={t("Naya model tabhi lagta hai jab 150 jawab par pichhle se behtar ho.")} />
      <ul>
        {slots.map((s) => (
          <li key={s.slot} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule/70 px-4 py-3 last:border-b-0">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-ink-soft">{t(PLACE[s.slot])}</p>
              <p className="text-[14.5px] text-ink">
                {s.active ? t("Apna model, {right}% sahi, vivaad {dispute}% pakde", { right: Math.round(s.active.accuracy * 100), dispute: Math.round(s.active.disputeAccuracy * 100) }) : t(BEFORE[s.slot])}
              </p>
              {s.active ? <p className="num text-[12px] text-ink-soft">{formatDateIST(s.active.at)}</p> : null}
            </div>
            {canChange && s.canRollBack ? <Button size="sm" onClick={() => void post("/api/model", { slot: s.slot }).then((r) => { toast.show({ tone: r.ok ? undefined : "error", title: r.message }); router.refresh(); })}>{t("Pichhla wapas lao")}</Button> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
