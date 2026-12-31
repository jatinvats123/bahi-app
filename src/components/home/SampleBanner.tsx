import { FlaskIcon } from "@phosphor-icons/react/ssr";
import Link from "next/link";
import { getSignedIn } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { hasSample } from "@/lib/store/sample";
import { asTenant, tenantDb } from "@/lib/tenant";

/** On every page of a shop filled with sample data, so made-up numbers are never taken for real ones. */
export async function SampleBanner() {
  const shopId = (await getSignedIn())?.member?.shopId;
  if (!shopId || !(await asTenant(shopId, () => hasSample(tenantDb())).catch(() => false))) return null;
  const t = await getT();
  return (
    <div role="note" data-testid="sample-banner" className="border-b border-rule bg-paper-sunk px-[var(--gutter)] py-2.5 text-[13.5px] text-ink md:pl-[calc(var(--margin-x)+var(--gutter))]">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <FlaskIcon size={17} weight="bold" aria-hidden className="shrink-0" />
        <span><b>{t("Sample data.")}</b> {t("Ye customers aur bills banaye hue hain. Kisi ko kuch nahi jaata.")}</span>
        <Link href="/live" className="font-semibold underline underline-offset-4">{t("Asli test payment link dekhein")}</Link>
      </p>
    </div>
  );
}
