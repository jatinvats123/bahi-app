import { BrainIcon } from "@phosphor-icons/react/ssr";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SignOut } from "@/components/account/SignOut";
import { Connections } from "@/components/connect/Connections";
import { CollectionsSettings } from "@/components/settings/CollectionsSettings";
import { IntegrationHealthCard } from "@/components/settings/IntegrationHealth";
import { TelegramCard } from "@/components/settings/TelegramCard";
import { ReplyModelCard } from "@/components/settings/ReplyModelCard";
import { BusinessCard, PeopleCard, TrainingConsent } from "@/components/settings/ShopCards";
import { LanguagePicker } from "@/components/shell/LanguagePicker";
import { PageHeader } from "@/components/shell/PageHeader";
import { ThemeSegment } from "@/components/shell/ThemeSegment";
import { Card, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { shopPage } from "@/lib/auth/session";
import { BANK_RATES, bankRateVersion } from "@/lib/collect/bank-rate";
import { slotViews } from "@/lib/collect/learning";
import { parseStageDays } from "@/lib/collect/schedule";
import { getPublicConfig } from "@/lib/config";
import { getEnv } from "@/lib/env";
import { getT } from "@/lib/i18n/server";
import { connectedShops, connectionMap } from "@/lib/store/connections";
import { getSettings } from "@/lib/store/settings";
import { listChats } from "@/lib/store/chats";
import { listClients } from "@/lib/store/customers";
import { listPeople, webhookSecretOf } from "@/lib/store/shops";
import { telegramMissing } from "@/lib/integrations/telegram/live";
import { PLAN_SHOPS } from "@/lib/swytch/providers";
import { FIRST_SHOP, GUEST_SHOP, tenantDb } from "@/lib/tenant";

export const metadata: Metadata = { title: "Settings" };

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    // Container query: in the narrow right column the label stacks above the value.
    <div className="@container border-b border-rule/70 px-4 py-3 last:border-b-0">
      <div className="grid gap-1 @md:grid-cols-[180px_minmax(0,1fr)] @md:gap-4">
        <dt className="text-[13px] font-semibold text-ink-soft">{label}</dt>
        <dd className="min-w-0 text-sm text-ink [overflow-wrap:anywhere]">
          {children}
          {hint ? <p className="mt-0.5 text-[12.5px] text-ink-soft">{hint}</p> : null}
        </dd>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return shopPage(async (me) => {
    const t = await getT();
    const env = getEnv();
    const db = tenantDb();
    const c = getPublicConfig();
    const owner = me.role === "owner";
    const first = me.shopId === FIRST_SHOP;
    const collect = await getSettings(db);
    const guest = first && env.LIVE_GUEST ? await getSettings(db, GUEST_SHOP) : null;
    const rate = BANK_RATES.at(-1)!;
    const secret = owner && !first ? await webhookSecretOf(db, me.shopId) : null;
    const slots = c.mode === "live" ? { used: await connectedShops(db), allowed: PLAN_SHOPS[env.SWYTCHCODE_PLAN] } : null;

    return (
      <div className="pb-16">
        <PageHeader title={t("Settings")} lead={t("Aapki dukaan, aapke account aur aapke log.")} actions={c.publicDemo ? undefined : <SignOut />} />

        <div className="after-margin grid max-w-[1180px] grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            <Connections initial={Object.fromEntries(await connectionMap(db))} canChange={owner && !c.publicDemo} webhook={secret ? { url: `${env.BAHI_PUBLIC_URL.replace(/\/$/, "")}/api/webhooks/razorpay/${me.shopId}`, secret } : null} slots={slots} />
            {first && !c.publicDemo && (c.mode === "mock" || !telegramMissing().length) ? <TelegramCard chats={(await listChats(db)).map((x) => ({ customerId: x.customerId, name: x.name }))} customers={(await listClients(db)).map((x) => ({ id: x.id, name: x.name }))} canChange={owner} /> : null}
            <CollectionsSettings
              stopped={collect.stopped}
              guestStopped={guest?.stopped ?? null}
              days={parseStageDays(collect.stageDays)}
              msmeOn={collect.msmeConfirmedAt !== null && collect.bankRateConfirmed === bankRateVersion()}
              rate={{ ...rate, version: bankRateVersion() }}
            />
            <p className="px-1 text-[13.5px] text-ink-soft"><Link href="/status" className="font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Status")}</Link>: {t("Kahin kuch atka hai ya nahi, yahan dikhta hai.")}</p>
          </div>

          <div className="min-w-0 space-y-6">
            <Card labelledBy="look-title">
              <CardHeader id="look-title" title={t("Bhasha aur dikhawat")} hint={t("Customer ko message unki apni bhasha mein hi jaate hain.")} />
              <div className="flex flex-wrap gap-3 px-4 py-4">
                <LanguagePicker />
                <ThemeSegment />
              </div>
            </Card>
            <BusinessCard name={c.businessName} slackOps={c.slackOpsChannel} slackApprovals={c.slackApprovalsChannel} fixedSlack={first} canChange={owner && !c.publicDemo} />
            {c.publicDemo ? null : <PeopleCard people={await listPeople(db)} me={me.userId} canChange={owner} />}
            <TrainingConsent on={collect.trainingConsentAt !== null} canChange={owner && !c.publicDemo} />
            {first ? <ReplyModelCard slots={await slotViews(db)} canChange={owner && !c.publicDemo} /> : null}
            <p className="px-1 text-[13.5px] text-ink-soft">
              {t("Approval aur refund ki seema Trust page par hai.")} <Link href="/trust" className="font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Trust")}</Link>, <Link href="/pricing" className="font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Plan")}</Link>
            </p>
            {first ? (
              <details className="group">
                <summary className="cursor-pointer rounded-bahi px-1 py-2 text-[14.5px] font-semibold text-ink">{t("Bahi chalane wale ke liye")}</summary>
                <div className="mt-3 space-y-6">
                <IntegrationHealthCard mode={c.mode} />
                <Card labelledBy="swytch-title">
                  <CardHeader
                    id="swytch-title"
                    title={t("Swytchcode")}
                    hint={t("Har bahar ka kaam (Razorpay, PayPal, Gmail, Slack, Notion) Swytchcode se hota hai: policy check, retry, audit.")}
                    action={c.mode === "mock" ? <Chip tone="pending">{t("Mock mode")}</Chip> : <Chip tone="paid">{t("Live sandbox")}</Chip>}
                  />
                  <dl>
                    <Row label={t("Mode")} hint={c.mode === "mock" ? t("Fixtures se data. Koi account nahi chahiye, koi asli call nahi.") : t("Sandbox accounts par asli calls.")}>
                      <span className="num">{t("SWYTCH_MODE=")}{c.mode}</span>
                    </Row>
                    <Row label={t("Execution")} hint={t("Har call Swytchcode kernel se: input check, policy, credentials, retry, audit. Keys kabhi app mein nahi aati.")}>
                      <span className="num">swytchcode exec</span>
                    </Row>
                    <Row label={t("PayPal currency")} hint={c.swytch.paypalCurrency === "USD" ? t("Sandbox INR invoice nahi leta, isliye PayPal mein USD. Bahi mein rupaye hi dikhte hain.") : undefined}>
                      <span className="num">
                        {c.swytch.paypalCurrency}
                        {c.swytch.paypalCurrency === "USD" ? t(", 1 USD = {inrPerUsd} INR (demo rate)", { inrPerUsd: c.swytch.inrPerUsd }) : ""}
                      </span>
                    </Row>
                  </dl>
                </Card>

                <Card labelledBy="brain-title">
                  <CardHeader
                    id="brain-title"
                    title={t("Agent brain")}
                    hint={t("Vercel AI SDK. Gemini pehle, Groq fallback.")}
                    action={<BrainIcon size={20} weight="duotone" className="text-ink-soft" aria-hidden />}
                  />
                  <dl>
                    <Row label={t("Gemini")} hint={t("Models kram se aazmaaye jaate hain. Free tier: 20 requests har din har model.")}>
                      {c.models.gemini.configured ? <Chip tone="paid">{t("Key set")}</Chip> : <Chip>{t("Key nahi")}</Chip>}
                      {c.models.gemini.backupKey ? <Chip tone="paid" className="ml-1.5">{t("Backup key")}</Chip> : <Chip className="ml-1.5">{t("Backup key nahi")}</Chip>}
                      <span className="num mt-1 block text-[12.5px] break-words text-ink-soft">{c.models.gemini.model.split(",").join(" > ")}</span>
                    </Row>
                    <Row label={t("Groq (fallback)")}>
                      {c.models.groq.configured ? <Chip tone="paid">{t("Key set")}</Chip> : <Chip>{t("Key nahi")}</Chip>}
                      <span className="num mt-1 block text-[12.5px] break-words text-ink-soft">{c.models.groq.model.split(",").join(" > ")}</span>
                    </Row>
                  </dl>
                </Card>
                </div>
              </details>
            ) : null}
          </div>
        </div>
      </div>
    );
  });
}
