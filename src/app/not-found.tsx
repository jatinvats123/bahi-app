import Link from "next/link";
import { buttonClasses } from "@/components/ui/Button";
import { getT } from "@/lib/i18n/server";

export default async function NotFound() {
  const t = await getT();
  return (
    <div className="after-margin pt-16 pb-16">
      <h1 className="text-[34px] leading-tight font-medium text-ink">{t("Ye panna khata mein nahi hai.")}</h1>
      <p className="mt-2 text-[15px] text-ink-soft">{t("Link galat ho sakta hai.")}</p>
      <Link href="/" className={buttonClasses("primary", "md", "mt-6")}>
        {t("Command par wapas")}
      </Link>
    </div>
  );
}
