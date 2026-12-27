import type { Metadata, Viewport } from "next";
import { Fraunces, IBM_Plex_Mono, Manrope, Tiro_Devanagari_Hindi } from "next/font/google";
import { headers } from "next/headers";
import { connection } from "next/server";
import { StoppedBanner } from "@/components/home/StoppedBanner";
import { BottomBar, MobileTopBar } from "@/components/shell/BottomBar";
import { DemoControls } from "@/components/shell/DemoControls";
import { OfflineBanner } from "@/components/shell/OfflineBanner";
import { PublicDemoBanner } from "@/components/shell/PublicDemoBanner";
import { Sidebar } from "@/components/shell/Sidebar";
import { THEME_INIT_SCRIPT } from "@/components/shell/theme-script";
import { ToastProvider } from "@/components/ui/Toast";
import { getSignedIn } from "@/lib/auth/session";
import { APP_NAME, brand } from "@/lib/brand";
import { getPublicConfig } from "@/lib/config";
import { LanguageProvider } from "@/lib/i18n/client";
import { LANGS, translator } from "@/lib/i18n/core";
import { dictionaryOf, getLang, saidOf } from "@/lib/i18n/server";
import { asTenant, FIRST_SHOP } from "@/lib/tenant";
import "./globals.css";

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["opsz", "SOFT"],
});

const manrope = Manrope({ variable: "--font-manrope", subsets: ["latin"] });

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const tiroDeva = Tiro_Devanagari_Hindi({
  variable: "--font-tiro-deva",
  subsets: ["devanagari"],
  weight: "400",
});

export const metadata: Metadata = {
  title: { default: `${APP_NAME}: ${brand.TAGLINE}`, template: `%s | ${APP_NAME}` },
  description: brand.DESCRIPTION,
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5efe3" },
    { media: "(prefers-color-scheme: dark)", color: "#15110f" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Env (mock/live mode) and the session are read per request, not baked in at build time.
  await connection();
  const [lang, who] = [await getLang(), await getSignedIn().catch(() => null)];
  const t = translator(dictionaryOf(lang));
  // The visitor demo keeps its own plain page (header set by src/proxy.ts), also for a signed-in owner.
  const plain = (await headers()).get("x-bahi-guest") === "1";
  const member = !plain && who?.member?.onboardingStep === null ? who.member : null;
  const config = member ? await asTenant(member.shopId, async () => getPublicConfig()).catch(() => null) : null;

  return (
    <html lang={LANGS.find((l) => l.id === lang)!.html} suppressHydrationWarning className={`${fraunces.variable} ${manrope.variable} ${plexMono.variable} ${tiroDeva.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-[100dvh]">
        <a
          href="#main"
          className="sr-only z-50 rounded-bahi bg-ink px-3 py-2 text-sm font-semibold text-paper focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          {t("Seedha kaam par jao")}
        </a>
        <LanguageProvider lang={lang} dict={dictionaryOf(lang)} said={saidOf(lang)}>
          <ToastProvider>
            {config ? (
              <>
                <Sidebar businessName={config.businessName} mode={config.mode} agentMode={config.agentMode} />
                <div className="min-h-[100dvh] md:pl-[var(--sidebar-w)]">
                  <MobileTopBar businessName={config.businessName} mode={config.mode} agentMode={config.agentMode} />
                  {config.publicDemo ? <PublicDemoBanner /> : null}
                  <OfflineBanner />
                  <StoppedBanner />
                  <main id="main" className="ledger-paper min-h-[100dvh] pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-0">
                    {children}
                  </main>
                </div>
                <BottomBar />
                {member?.shopId === FIRST_SHOP ? <DemoControls mode={config.mode} agentMode={config.agentMode} publicDemo={config.publicDemo} modelReady={config.models.gemini.configured || config.models.groq.configured} /> : null}
              </>
            ) : (
              <main id="main" className="min-h-[100dvh]">
                {children}
              </main>
            )}
          </ToastProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
