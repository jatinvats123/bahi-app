"use client";

import { CheckIcon, StorefrontIcon, WhatsappLogoIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AddCustomer } from "@/components/books/AddCustomer";
import { ImportBox } from "@/components/books/ImportBox";
import { ConnectCard } from "@/components/connect/ConnectCard";
import { post } from "@/components/home/post";
import { Button, buttonClasses } from "@/components/ui/Button";
import { CopyId } from "@/components/ui/CopyId";
import { Field, inputClass } from "@/components/ui/Field";
import { formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { SignOut } from "./SignOut";

export interface OnboardingState {
  step: number;
  business: string;
  razorpay: boolean;
  customers: { id: string; name: string }[];
}

const STEPS = ["Business", "Payment", "Customer", "Pehla link"];

/** Four short pages: the business, Razorpay, customers, and one real test link. Progress is saved on the server. */
export function Onboarding({ initial, canChange }: { initial: OnboardingState; canChange: boolean }) {
  const t = useT();
  const router = useRouter();
  const [step, setStep] = useState(initial.step);
  // Fresh rows after an import arrive as new props.
  const { customers, razorpay } = initial;

  async function go(next: number | null) {
    const r = await post("/api/shop", { do: "step", step: next });
    if (!r.ok) return;
    if (next === null) {
      router.replace("/");
      router.refresh();
    } else {
      setStep(next);
      router.refresh();
    }
  }

  if (!canChange) {
    return (
      <>
        <h1 className="text-[30px] leading-tight font-medium text-ink">{t("Dukaan abhi ban rahi hai")}</h1>
        <p className="mt-2 text-[15px] text-ink-soft">{t("Owner setup poora kar lein, phir ye page dobara kholein.")}</p>
        <div className="mt-6"><SignOut /></div>
      </>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <ol className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]" aria-label={t("Setup")}>
          {STEPS.map((name, i) => {
            const n = i + 1;
            return (
              <li key={name} aria-current={n === step ? "step" : undefined} className={`inline-flex items-center gap-1.5 border-b-2 pb-1 ${n === step ? "border-bahi font-semibold text-ink" : n < step ? "border-transparent text-paid-ink" : "border-transparent text-ink-soft"}`}>
                {n < step ? <CheckIcon size={14} weight="bold" aria-label={t("Ho gaya")} /> : null}
                {t(name)}
              </li>
            );
          })}
        </ol>
        <SignOut />
      </div>
      <div className="mt-8">
        {step === 1 ? <Business onDone={() => { setStep(2); router.refresh(); }} /> : null}
        {step === 2 ? (
          <section>
            <Title title={t("Paisa kis account mein aaye?")} lead={t("Apna Razorpay jodein. Abhi test key se, isliye asli paisa nahi hilega.")} />
            <div className="paper-card mt-6">
              <ConnectCard provider="razorpay" status={razorpay ? "connected" : "none"} canChange open onChange={() => router.refresh()} />
            </div>
            <Next disabled={!razorpay} onNext={() => void go(3)} />
          </section>
        ) : null}
        {step === 3 ? (
          <section>
            <Title title={t("Kisse paisa lena hai?")} lead={t("Ek customer jodein, ya apni purani list CSV ya Excel se laayein.")} />
            <div className="mt-6 grid gap-8 lg:grid-cols-2">
              <AddCustomer onDone={() => router.refresh()} />
              <ImportBox onDone={() => router.refresh()} />
            </div>
            {customers.length ? <p className="mt-6 text-[14px] text-paid-ink" role="status">{t("{n} customer jud gaye: {names}", { n: customers.length, names: customers.slice(-3).map((c) => c.name).join(", ") })}</p> : null}
            <Next disabled={!customers.length} onNext={() => void go(4)} />
          </section>
        ) : null}
        {step < 4 && !customers.length ? <LookAround /> : null}
        {step === 4 ? <FirstLink customers={customers} business={initial.business} onDone={() => void go(null)} /> : null}
      </div>
    </>
  );
}

function Title({ title, lead }: { title: string; lead: string }) {
  return (
    <>
      <h1 className="text-[30px] leading-tight font-medium tracking-tight text-ink sm:text-[34px]">{title}</h1>
      <p className="mt-2 max-w-[58ch] text-[15px] text-ink-soft">{lead}</p>
    </>
  );
}

function Next({ disabled, onNext }: { disabled: boolean; onNext: () => void }) {
  const t = useT();
  return (
    <div className="mt-8 border-t border-rule pt-5">
      <Button variant="primary" size="lg" disabled={disabled} onClick={onNext}>{t("Aage badhein")}</Button>
    </div>
  );
}

/** For someone who only wants to see the app: no Razorpay account, no typing. */
function LookAround() {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <aside aria-labelledby="look-around" className="mt-8 rounded-bahi border border-rule bg-paper-sunk px-5 py-5">
      <h2 id="look-around" className="text-[19px] font-bold text-ink">{t("Sirf dekhna hai?")}</h2>
      <p className="mt-1 max-w-[58ch] text-[14.5px] text-ink-soft">{t("Razorpay ki zaroorat nahi. Hum banaye hue customers aur bills se bhari dukaan kholte hain. Isse kisi ko kuch nahi jaata.")}</p>
      <Button
        className="mt-4"
        size="lg"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setProblem(null);
          void post("/api/shop", { do: "sample" }).then((r) => {
            if (!r.ok) {
              setBusy(false);
              return setProblem(r.message);
            }
            router.replace("/");
            router.refresh();
          });
        }}
      >
        <StorefrontIcon size={19} weight="bold" aria-hidden />
        {busy ? t("Dukaan ban rahi hai") : t("Sample data se dekhein")}
      </Button>
      {problem ? <p role="alert" className="mt-3 text-[13.5px] text-blocked-ink">{t(problem)}</p> : null}
    </aside>
  );
}

function Business({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [v, setV] = useState({ name: "", phone: "", city: "", gstin: "" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const badGst = v.gstin.trim() !== "" && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(v.gstin.trim());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setProblem(null);
        void post("/api/shop", { do: "create", ...v }).then((r) => {
          setBusy(false);
          if (r.ok) onDone();
          else setProblem(r.message);
        });
      }}
    >
      <Title title={t("Aapki dukaan ka naam?")} lead={t("Yahi naam invoice aur reminder par jayega.")} />
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <Field className="sm:col-span-2" label={t("Business ka naam")} autoComplete="organization" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <Field label={t("Phone")} type="tel" autoComplete="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} hint={t("Zaroori nahi.")} />
        <Field label={t("Shehar")} autoComplete="address-level2" value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} hint={t("Zaroori nahi.")} />
        <Field className="sm:col-span-2" label="GSTIN" value={v.gstin} onChange={(e) => setV({ ...v, gstin: e.target.value })} hint={t("Zaroori nahi.")} error={badGst ? t("GSTIN 15 akshar ka hota hai, jaise 27ABCDE1234F1Z5.") : null} />
      </div>
      {problem ? <p role="alert" className="mt-4 text-[13.5px] text-blocked-ink">{t(problem)}</p> : null}
      <div className="mt-8 border-t border-rule pt-5">
        <Button type="submit" variant="primary" size="lg" disabled={busy || v.name.trim().length < 2 || badGst}>{busy ? t("Ruko") : t("Aage badhein")}</Button>
      </div>
    </form>
  );
}

const AMOUNTS = [10, 100, 500];

function FirstLink({ customers, business, onDone }: { customers: { id: string; name: string }[]; business: string; onDone: () => void }) {
  const t = useT();
  const [who, setWho] = useState(customers[0]?.id ?? "");
  const [amount, setAmount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; amount: number } | null>(null);

  async function make() {
    setBusy(true);
    setProblem(null);
    const r = await post<{ payUrl: string }>("/api/shop", { do: "test_link", clientId: who, amountInr: amount });
    setBusy(false);
    if (r.ok && r.payUrl) setLink({ url: r.payUrl, amount });
    else setProblem(r.message);
  }

  if (link) {
    const text = t("Namaste, {business} ka {amount} ka payment link: {url}", { business, amount: formatINR(link.amount), url: link.url });
    return (
      <section>
        <Title title={t("Link taiyaar hai")} lead={t("Ise kholkar dekhein ya customer ko bhejein. Ye test link hai, asli paisa nahi katega.")} />
        <p className="num mt-6 rounded-bahi border border-rule bg-paper-raised px-4 py-3 text-[15px] break-all text-ink" data-testid="first-link">
          {link.url} <CopyId value={link.url} />
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a className={buttonClasses("secondary", "lg")} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
            <WhatsappLogoIcon size={20} aria-hidden />
            {t("WhatsApp par bhejein")}
          </a>
          <Button variant="primary" size="lg" onClick={onDone}>{t("Bahi kholein")}</Button>
        </div>
      </section>
    );
  }
  return (
    <section>
      <Title title={t("Ek test link banayein")} lead={t("Razorpay ka asli link banega, test mode mein.")} />
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <label className="block text-[13.5px] font-semibold text-ink">
          {t("Customer")}
          <select className={`${inputClass} mt-1.5 font-normal`} value={who} onChange={(e) => setWho(e.target.value)}>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <fieldset>
          <legend className="text-[13.5px] font-semibold text-ink">{t("Amount")}</legend>
          <div className="mt-1.5 flex gap-2">
            {AMOUNTS.map((a) => (
              <Button key={a} size="lg" variant={a === amount ? "primary" : "secondary"} aria-pressed={a === amount} onClick={() => setAmount(a)} className="num flex-1 px-2">{formatINR(a)}</Button>
            ))}
          </div>
        </fieldset>
      </div>
      {problem ? <p role="alert" className="mt-4 text-[13.5px] text-blocked-ink">{t(problem)}</p> : null}
      <div className="mt-8 flex flex-wrap gap-2 border-t border-rule pt-5">
        <Button variant="primary" size="lg" disabled={busy || !who} onClick={() => void make()}>{busy ? t("Link ban raha hai") : t("Test link banayein")}</Button>
        <Button variant="ghost" size="lg" onClick={onDone}>{t("Baad mein")}</Button>
      </div>
    </section>
  );
}
