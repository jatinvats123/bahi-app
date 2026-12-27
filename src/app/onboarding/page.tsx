import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Onboarding } from "@/components/account/Onboarding";
import { FrontPage } from "@/components/shell/FrontPage";
import { getSignedIn } from "@/lib/auth/session";
import { connectionMap } from "@/lib/store/connections";
import { listClients } from "@/lib/store/customers";
import { getShopRow } from "@/lib/store/shops";
import { asTenant, tenantDb } from "@/lib/tenant";

export const metadata: Metadata = { title: "Shuru karein" };

export default async function OnboardingPage() {
  const who = await getSignedIn();
  if (!who) redirect("/login");
  const m = who.member;
  if (m && m.onboardingStep === null) redirect("/");
  // The owner sets the shop up. Staff who join early wait on the finished pages.
  const state = m
    ? await asTenant(m.shopId, async () => ({ step: m.onboardingStep ?? 2, business: (await getShopRow(tenantDb()))?.name ?? "", razorpay: (await connectionMap()).get("razorpay") === "connected", customers: (await listClients()).map((c) => ({ id: c.id, name: c.name })) }))
    : { step: 1, business: "", razorpay: false, customers: [] };
  return (
    <FrontPage wide>
      <Onboarding initial={state} canChange={!m || m.role === "owner"} />
    </FrontPage>
  );
}
