import { CheckIcon } from "@phosphor-icons/react/ssr";
import type { Metadata } from "next";
import Link from "next/link";
import { FrontPage } from "@/components/shell/FrontPage";
import { PageHeader } from "@/components/shell/PageHeader";
import { buttonClasses } from "@/components/ui/Button";
import { getSignedIn } from "@/lib/auth/session";
import { formatINR } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { EVERY_PLAN, PLANS } from "@/lib/plans";

export const metadata: Metadata = { title: "Plan" };

/** Plans from src/lib/plans.ts, as one ledger-style list. Nothing here charges anyone. */
export default async function PricingPage() {
  const t = await getT();
  const inside = Boolean((await getSignedIn())?.member);
  const body = (
    <>
      <ul className="border-t border-ink/70">
        {PLANS.map((p) => (
          <li key={p.id} className={`grid gap-x-8 gap-y-3 border-b border-rule py-6 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)] ${p.highlight ? "border-l-[3px] border-l-bahi pl-4" : ""}`}>
            <div>
              <h2 className="font-serif text-[24px] leading-tight font-medium text-ink">{p.name}</h2>
              <p className="mt-1 text-[14px] text-ink-soft">{t(p.forWhom)}</p>
              <p className="mt-3 text-ink">
                <span className="font-serif text-[34px] leading-none font-medium tabular-nums">{p.monthlyInr ? formatINR(p.monthlyInr) : t("Muft")}</span>
                {p.monthlyInr ? <span className="ml-1.5 text-[13.5px] text-ink-soft">{t("mahina, GST alag")}</span> : null}
              </p>
            </div>
            <ul className="space-y-2 text-[14.5px] text-ink">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2">
                  <CheckIcon size={16} weight="bold" aria-hidden className="mt-1 shrink-0 text-paid-ink" />
                  {t(f)}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-[14.5px] text-ink">
        <span className="font-semibold">{t("Har plan mein:")}</span> {EVERY_PLAN.map((f) => t(f)).join(", ")}.
      </p>
      <p className="mt-2 text-[13.5px] text-pending-ink">{t("Abhi kisi plan ka paisa nahi liya jaata. Ye daam badal sakte hain.")}</p>
      {inside ? null : <Link href="/login" className={buttonClasses("primary", "lg", "mt-6")}>{t("Shuru karein")}</Link>}
    </>
  );
  const lead = t("Razorpay apni fees alag leta hai. Bahi aapke payment se hissa nahi leta.");
  if (!inside) {
    return (
      <FrontPage wide>
        <h1 className="text-[34px] leading-tight font-medium tracking-tight text-ink md:text-[44px]">{t("Plan")}</h1>
        <p className="mt-2 mb-8 text-[15px] text-ink-soft">{lead}</p>
        {body}
      </FrontPage>
    );
  }
  return (
    <div className="pb-16">
      <PageHeader title={t("Plan")} lead={lead} />
      <div className="after-margin max-w-[900px]">{body}</div>
    </div>
  );
}
