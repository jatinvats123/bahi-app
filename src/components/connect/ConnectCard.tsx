"use client";

import { EnvelopeSimpleIcon, CurrencyInrIcon, SlackLogoIcon, type Icon } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { CopyId } from "@/components/ui/CopyId";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useT } from "@/lib/i18n/client";
import { PROVIDERS, type Provider } from "@/lib/swytch/providers";

export type Status = "connected" | "pending" | "none";
export type Statuses = Partial<Record<Provider, Status>>;

const LOOK: Record<Provider, { icon: Icon; why: string }> = {
  razorpay: { icon: CurrencyInrIcon, why: "Payment link banane aur paisa lene ke liye. Zaroori." },
  gmail: { icon: EnvelopeSimpleIcon, why: "Aapke apne email se invoice aur reminder bhejne ke liye." },
  slack: { icon: SlackLogoIcon, why: "Team ko khabar dene ke liye. Zaroori nahi." },
};

export async function readStatuses(refresh: boolean): Promise<Statuses | null> {
  try {
    const r = await fetch(`/api/connections${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as { connections: Statuses }).connections : null;
  } catch {
    return null;
  }
}

function RazorpayForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const live = id.trim().startsWith("rzp_live_");
  return (
    <form
      className="mt-4 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setProblem(null);
        void post("/api/connections", { do: "key", provider: "razorpay", id: id.trim(), secret: secret.trim() }).then((r) => {
          setBusy(false);
          setSecret("");
          if (!r.ok) return setProblem(r.message);
          toast.show({ title: r.message });
          onDone();
        });
      }}
    >
      <ol className="list-decimal space-y-1 pl-5 text-[13.5px] text-ink-soft">
        <li>{t("Razorpay dashboard kholein aur upar Test mode chunein.")}</li>
        <li>{t("Account & Settings, phir API keys, phir Generate key.")}</li>
        <li>{t("Dono yahan daalein.")}</li>
      </ol>
      <Field label={t("Key ID")} value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="rzp_test_..." error={live ? t("Ye live key hai. Abhi sirf test key (rzp_test_) chalti hai.") : null} />
      <Field label={t("Key secret")} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" hint={t("Swytchcode ise is server par band karke rakhta hai. Bahi ise dobara nahi dikhata.")} error={problem ? t(problem) : null} />
      <Button type="submit" variant="primary" disabled={busy || live || !id.trim() || !secret.trim()}>{busy ? t("Check kar rahe hain") : t("Razorpay connect karein")}</Button>
    </form>
  );
}

/** Connect and disconnect one account. Google and Slack open their own sign-in in a small window. */
export function ConnectCard({ provider, status, canChange, open = false, onChange }: { provider: Provider; status: Status; canChange: boolean; open?: boolean; onChange: () => void }) {
  const t = useT();
  const toast = useToast();
  const { name, how } = PROVIDERS[provider];
  const { icon: Mark, why } = LOOK[provider];
  const [form, setForm] = useState(open);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });

  // While the sign-in window is open, ask Swytchcode every 3 seconds whether it worked.
  useEffect(() => {
    if (!waiting) return;
    const started = Date.now();
    const timer = setInterval(() => {
      void readStatuses(true).then((s) => {
        if (s?.[provider] === "connected" || Date.now() - started > 10 * 60_000) {
          setWaiting(false);
          changed.current();
        }
      });
    }, 3_000);
    return () => clearInterval(timer);
  }, [waiting, provider]);

  const connect = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    // Opened inside the click, before the link is ready, so the browser does not block it.
    const popup = window.open("", "bahi-connect", "width=520,height=720");
    const r = await post<{ url: string | null; connected: boolean }>("/api/connections", { do: "connect", provider });
    setBusy(false);
    if (!r.ok || !r.url) popup?.close();
    if (!r.ok) return setProblem(r.message);
    if (r.connected) {
      toast.show({ title: r.message });
      return changed.current();
    }
    if (popup && r.url) popup.location.href = r.url;
    else if (r.url) window.location.assign(r.url);
    setWaiting(true);
  }, [provider, toast]);

  async function remove() {
    if (!window.confirm(t("{name} hata dein? Iske bina ye kaam ruk jayega.", { name }))) return;
    setBusy(true);
    const r = await post("/api/connections", { do: "disconnect", provider });
    setBusy(false);
    toast.show({ tone: r.ok ? undefined : "error", title: r.message });
    onChange();
  }

  const on = status === "connected";
  return (
    <div id={`connect-${provider}`} className="border-b border-rule/70 px-4 py-4 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-[200px] gap-3">
          <Mark size={22} weight="duotone" aria-hidden className="mt-0.5 shrink-0 text-ink-soft" />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-ink">
              {name}
              {on ? <Chip tone="paid">{t("Connected")}</Chip> : waiting ? <Chip tone="pending">{t("Sign in ka intezaar")}</Chip> : null}
            </p>
            <p className="mt-0.5 text-[13px] text-ink-soft">{t(why)}</p>
          </div>
        </div>
        {!canChange ? null : on ? (
          <Button size="sm" disabled={busy} onClick={() => void remove()}>{t("Hata do")}</Button>
        ) : how === "key" ? (
          form ? null : <Button size="sm" variant="primary" onClick={() => setForm(true)}>{t("Connect karein")}</Button>
        ) : (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void connect()}>{busy ? t("Ruko") : t("Connect karein")}</Button>
        )}
      </div>
      {problem ? <p role="alert" className="mt-2 text-[13px] text-blocked-ink">{t(problem)}</p> : null}
      {how === "key" && form && !on && canChange ? <RazorpayForm onDone={onChange} /> : null}
    </div>
  );
}

/** Where Razorpay should send "payment received", with this shop's own secret. */
export function WebhookHelp({ url, secret }: { url: string; secret: string }) {
  const t = useT();
  const local = !url.startsWith("https://");
  return (
    <details className="border-t border-rule/70 px-4 py-4">
      <summary className="cursor-pointer text-[14px] font-semibold text-ink">{t("Payment aate hi khate mein likhna (webhook)")}</summary>
      <p className="mt-2 text-[13px] text-ink-soft">{t("Razorpay mein Account & Settings, phir Webhooks, phir Add new. Neeche ka address aur secret daalein aur payment_link.paid, payment_link.partially_paid aur payment_link.cancelled chunein.")}</p>
      <dl className="mt-3 space-y-2 text-[13px]">
        <div><dt className="font-semibold text-ink-soft">{t("Address")}</dt><dd className="num break-all text-ink">{url} <CopyId value={url} /></dd></div>
        <div><dt className="font-semibold text-ink-soft">{t("Secret")}</dt><dd className="num break-all text-ink">{secret} <CopyId value={secret} /></dd></div>
      </dl>
      {local ? <p className="mt-2 text-[12.5px] text-pending-ink">{t("Ye address sirf isi computer par chalta hai, isliye Razorpay yahan tak nahi pahunchega. Tab tak payment khud paid likhein.")}</p> : null}
    </details>
  );
}
