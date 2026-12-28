"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { post } from "@/components/home/post";
import { useT } from "@/lib/i18n/client";

export const authClient = createAuthClient();

const SAID: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Email ya password sahi nahi hai.",
  USER_ALREADY_EXISTS: "Is email se account pehle se hai. Sign in karein.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Is email se account pehle se hai. Sign in karein.",
  PASSWORD_TOO_SHORT: "Password 10 akshar ya usse lamba rakhein.",
  INVALID_EMAIL: "Email sahi nahi hai.",
};

/** Sign in, or make an account. With an invite link the new person joins that shop as staff. */
export function SignInForm({ invite, sample, goTo = "/" }: { invite: string | null; sample: boolean; goTo?: string }) {
  const t = useT();
  const router = useRouter();
  const [mode, setMode] = useState<"in" | "up">(invite ? "up" : "in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const up = mode === "up";

  async function enter() {
    if (invite) {
      const joined = await post("/api/join", { invite });
      if (!joined.ok) return void setProblem(joined.message);
    }
    router.replace(goTo);
    router.refresh();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const r = await (up ? authClient.signUp.email({ name: name.trim(), email, password }) : authClient.signIn.email({ email, password }));
    if (r.error) setProblem(r.error.status === 429 ? "Bahut baar koshish hui. Ek minute baad dobara karein." : (SAID[r.error.code ?? ""] ?? "Nahi ho paya. Dobara koshish karein."));
    else await enter();
    setBusy(false);
  }

  return (
    <>
      <h1 className="text-[34px] leading-[1.1] font-medium tracking-tight text-ink">{up ? t("Apna Bahi kholein") : t("Wapas aaiye")}</h1>
      <p className="mt-2 text-[15px] text-ink-soft">
        {invite ? t("Aapko ek dukaan mein staff ki tarah bulaya gaya hai. Account banayein ya sign in karein.") : up ? t("Dukaan ki jaankari, Razorpay, customer aur pehla test link. Bas itna.") : t("Email aur password se sign in karein.")}
      </p>
      <form onSubmit={submit} className="mt-7 space-y-5" noValidate>
        {up ? <Field label={t("Aapka naam")} name="name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} /> : null}
        <Field label={t("Email")} name="email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label={t("Password")} name="password" type="password" autoComplete={up ? "new-password" : "current-password"} required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} hint={up ? t("10 akshar ya usse lamba.") : undefined} error={problem ? t(problem) : null} />
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy || !email || !password || (up && !name.trim())}>
          {busy ? t("Ruko") : up ? t("Account banayein") : t("Sign in karein")}
        </Button>
      </form>
      <p className="mt-6 text-[14px] text-ink-soft">
        {up ? t("Account hai?") : t("Naye hain?")}{" "}
        <button type="button" onClick={() => { setMode(up ? "in" : "up"); setProblem(null); }} className="font-semibold text-bahi-ink underline-offset-4 hover:underline">
          {up ? t("Sign in karein") : t("Account banayein")}
        </button>
      </p>
      {sample ? (
        <div className="mt-8 border-t border-rule pt-5">
          <p className="text-[13px] text-pending-ink">{t("Mock mode: asli account nahi judte.")}</p>
          <Button className="mt-2" disabled={busy} onClick={() => void (async () => { setBusy(true); const r = await post("/api/demo/session", {}); if (r.ok) await enter(); else setProblem(r.message); setBusy(false); })()}>
            {t("Sample dukaan kholein")}
          </Button>
        </div>
      ) : null}
    </>
  );
}
