import { HandPalmIcon } from "@phosphor-icons/react/ssr";
import { getSignedIn } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getSettings } from "@/lib/store/settings";
import { StopSwitch } from "./StopSwitch";
import { getT } from "@/lib/i18n/server";

/** On every page while the emergency stop is on. */
export async function StoppedBanner() {
  const t = await getT();
  const shopId = (await getSignedIn())?.member?.shopId;
  const s = shopId ? await getDb().then((db) => getSettings(db, shopId)).catch(() => null) : null;
  if (!s?.stopped) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-blocked/40 bg-blocked/8 px-[var(--gutter)] py-2.5">
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-blocked-ink">
        <HandPalmIcon size={18} weight="bold" aria-hidden className="shrink-0" />
        {t("Emergency stop laga hai. Koi message nahi jaayega, koi paisa nahi hilega.")}
      </p>
      <StopSwitch stopped />
    </div>
  );
}
