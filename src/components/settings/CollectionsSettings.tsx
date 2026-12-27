"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { field } from "@/components/home/DecisionCard";
import { post } from "@/components/home/post";
import { StopSwitch } from "@/components/home/StopSwitch";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import type { Stage, StageDays } from "@/lib/collect/schedule";
import { formatDateIST } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

const STAGE: [Stage, string][] = [["polite", "Narm reminder"], ["firm", "Doosra reminder"], ["final", "Aakhri (aapki haan se)"], ["notice", "Formal notice (aapki haan se)"]];

export function CollectionsSettings({ stopped, guestStopped, days, msmeOn, rate }: { stopped: boolean; guestStopped: boolean | null; days: StageDays; msmeOn: boolean; rate: { from: string; pct: number; version: string } }) {
  const t = useT();
  const [v, setV] = useState(days);
  const [eligible, setEligible] = useState(false);
  const [rateOk, setRateOk] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const send = async (body: unknown) => {
    const r = await post("/api/collections", body);
    toast.show({ tone: r.ok ? undefined : "error", title: r.message });
    router.refresh();
  };
  return (
    <Card labelledBy="collect-title">
      <CardHeader id="collect-title" title={t("Vasooli")} hint={t("Reminder Som se Shani, subah 9 se shaam 7 (IST).")} action={<StopSwitch stopped={stopped} />} />
      <div className="border-b border-rule/70 px-4 py-4">
        <p className="text-[13px] font-semibold text-ink-soft">{t("Due date ke kitne din baad")}</p>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {STAGE.map(([id, name]) => (
            <label key={id} className="block text-[12.5px] text-ink-soft">
              {t(name)}
              <input type="number" min={1} max={180} className={`${field} num mt-1`} value={v[id] || ""} onChange={(e) => setV({ ...v, [id]: Number(e.target.value) })} />
            </label>
          ))}
        </div>
        <Button size="sm" className="mt-3" onClick={() => void send({ do: "timing", days: v })}>{t("Timing save karein")}</Button>
      </div>
      <div className="px-4 py-4">
        <p className="font-serif text-[16px] text-ink">{t("Late payment ka byaaj (MSMED Act)")}</p>
        <p className="mt-1 text-[13px] text-ink-soft">{t("RBI bank rate {pct}% ({from} se). Byaaj iska teen guna: {three}% saalana, har mahine jodkar. Estimate. Check with your CA.", { pct: rate.pct, from: formatDateIST(`${rate.from}T12:00:00+05:30`, { year: true }), three: rate.pct * 3 })}</p>
        {msmeOn ? (
          <Button size="sm" className="mt-3" onClick={() => void send({ do: "msme", on: false })}>{t("Band karein")}</Button>
        ) : (
          <>
            <label className="mt-3 flex items-start gap-2 text-[13.5px] text-ink">
              <input type="checkbox" className="mt-1" checked={eligible} onChange={(e) => setEligible(e.target.checked)} />
              {t("Mera business Udyam registered micro ya small enterprise hai aur is niyam ke layak hai.")}
            </label>
            <label className="mt-2 flex items-start gap-2 text-[13.5px] text-ink">
              <input type="checkbox" className="mt-1" checked={rateOk} onChange={(e) => setRateOk(e.target.checked)} />
              {t("Maine RBI ki website par ye rate dekh liya hai.")}
            </label>
            <Button size="sm" className="mt-3" disabled={!eligible || !rateOk} onClick={() => void send({ do: "msme", on: true, rate: rate.version })}>{t("Byaaj ka estimate chalu karein")}</Button>
          </>
        )}
      </div>
      {guestStopped !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/70 px-4 py-3 text-[13.5px] text-ink">
          {guestStopped ? t("Visitor demo ruka hua hai") : t("Visitor demo chalu hai")}
          <StopSwitch stopped={guestStopped} visitors />
        </div>
      ) : null}
    </Card>
  );
}
