"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardHeader } from "@/components/ui/Card";
import { useT } from "@/lib/i18n/client";
import { PROVIDER_IDS } from "@/lib/swytch/providers";
import { ConnectCard, readStatuses, WebhookHelp, type Statuses } from "./ConnectCard";

export function Connections({ initial, canChange, webhook, slots }: { initial: Statuses; canChange: boolean; webhook: { url: string; secret: string } | null; slots: { used: number; allowed: number } | null }) {
  const t = useT();
  const [now, setNow] = useState(initial);
  const refresh = useCallback(() => void readStatuses(false).then((s) => s && setNow(s)), []);
  // A shop may have been disconnected elsewhere, so ask Swytchcode once when the page opens.
  useEffect(() => {
    void readStatuses(true).then((s) => s && setNow(s));
  }, []);
  const full = slots !== null && slots.used >= slots.allowed && !Object.values(now).includes("connected");
  return (
    <Card labelledBy="connections">
      <CardHeader id="connections" title={t("Aapke account")} hint={canChange ? t("Har account Swytchcode se judta hai. Aapka paisa aur email kisi aur dukaan ke account se nahi jaata.") : t("Account sirf owner jod ya hata sakte hain.")} />
      {full ? <p role="alert" className="border-b border-rule/70 px-4 py-3 text-[13.5px] text-pending-ink">{t("Is Bahi par connected dukaanon ki seema poori ho gayi hai ({used} / {allowed}). Naya account judne ke liye Bahi chalane wale se Swytchcode plan badhane ko kahein.", slots!)}</p> : null}
      {PROVIDER_IDS.map((p) => <ConnectCard key={p} provider={p} status={now[p] ?? "none"} canChange={canChange} onChange={refresh} />)}
      {webhook && now.razorpay === "connected" ? <WebhookHelp {...webhook} /> : null}
    </Card>
  );
}
