import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApproveByLink } from "@/components/approvals/ApproveByLink";
import { FrontPage } from "@/components/shell/FrontPage";
import { getSignedIn } from "@/lib/auth/session";
import { formatINR, formatTimeIST } from "@/lib/format";
import { approvalReason } from "@/lib/guardrails/ask-owner";
import { getT } from "@/lib/i18n/server";
import { LINK_TOKEN_RE, readApprovalLink } from "@/lib/store/approval-links";
import { asTenant, currentShop, tenantDb } from "@/lib/tenant";

export const metadata: Metadata = { title: "Approval", robots: { index: false }, referrer: "no-referrer" };

/** The one-time link from WhatsApp. Opening it changes nothing; the owner signs in and presses a button. */
export default async function ApprovePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const who = await getSignedIn();
  if (!who?.member) redirect(LINK_TOKEN_RE.test(token) ? `/login?next=${encodeURIComponent(`/approve/${token}`)}` : "/login");
  const me = who.member;
  return asTenant(me.shopId, async () => {
    const t = await getT();
    const link = await readApprovalLink(tenantDb(), token);
    const a = link?.record;
    return (
      <FrontPage>
        <h1 className="text-[34px] leading-[1.1] font-medium tracking-tight text-ink">{t("Approval chahiye")}</h1>
        {!link || !a ? (
          <p className="mt-4 text-[15.5px] text-ink">{t("Ye link sahi nahi hai.")}</p>
        ) : (
          <>
            <p className="mt-6 font-serif text-[40px] leading-none font-medium text-ink tabular-nums">{formatINR(a.amountInr)}</p>
            <p className="mt-2 text-[18px] text-ink">{a.client}</p>
            <p className="text-[15px] text-ink-soft">{a.description}</p>
            <p className="mt-4 border-l-2 border-pending pl-3 text-[15px] text-ink">{t(approvalReason(a.policyId, currentShop().approvalThresholdInr))}</p>
            {link.state === "open" && me.role === "owner" ? (
              <ApproveByLink token={token} until={formatTimeIST(a.expiresAt)} />
            ) : (
              <p className="mt-6 text-[15.5px] font-semibold text-pending-ink" role="status">{link.state === "used" ? t("Ye link ek baar use ho chuka hai.") : link.state === "expired" ? t("Approval ka samay khatam ho chuka hai.") : t("Ye sirf owner kar sakte hain.")}</p>
            )}
          </>
        )}
      </FrontPage>
    );
  });
}
