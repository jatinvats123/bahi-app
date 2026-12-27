import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TermsForm } from "@/components/home/TermsForm";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardHeader } from "@/components/ui/Card";
import { shopPage } from "@/lib/auth/session";
import { buildNotice, type InterestView } from "@/lib/collect/notice";
import { getT } from "@/lib/i18n/server";
import { tenantDb } from "@/lib/tenant";

export const metadata: Metadata = { title: "Formal notice" };

const NO_INTEREST: Record<Extract<InterestView, { on: false }>["reason"], string> = {
  not_eligible: "Byaaj band hai. Settings mein batayein ki business MSMED Act ke layak hai.",
  rate_not_confirmed: "RBI bank rate badla hai. Settings mein naya rate confirm karein.",
  no_accepted_date: "Byaaj ke liye batayein ki kaam kab accept hua.",
  not_inr: "Byaaj ka estimate sirf rupaye ke bill par hota hai.",
  not_late: "Kanooni deadline abhi nahi nikli, isliye byaaj nahi.",
};

/** The formal notice as it would go out. It is sent only from "Aapke faisle", after a yes. */
export default function NoticePage({ params }: PageProps<"/notice/[id]">) {
  return shopPage(async () => {
    const t = await getT();
    const { id } = await params;
    const notice = await buildNotice(tenantDb(), id);
    if (!notice) notFound();
    const { inv, customer } = notice.bill;
    return (
      <div className="pb-16">
        <PageHeader title={t("Formal notice")} lead={t("{name}, {id}. Ye tabhi jaata hai jab aap haan karein.", { name: customer.name, id: inv.id })} />
        <div className="after-margin grid max-w-[1080px] gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Card labelledBy="notice-title">
            <CardHeader id="notice-title" title={t("Notice")} />
            <pre className="px-5 py-5 font-sans text-[14px] leading-relaxed break-words whitespace-pre-wrap text-ink">{notice.text}</pre>
          </Card>
          <Card labelledBy="terms-title">
            <CardHeader id="terms-title" title={t("Deadline aur byaaj")} hint={t(notice.interest.on ? "Estimate. Check with your CA." : NO_INTEREST[notice.interest.reason])} />
            <TermsForm invoiceId={inv.id} acceptedOn={inv.acceptedOn} agreedOn={inv.termsAgreed ? inv.dueOn : null} dueOn={inv.dueOn} />
          </Card>
        </div>
      </div>
    );
  });
}
