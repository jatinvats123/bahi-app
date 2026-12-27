import { z } from "zod";
import { forgetCorrections } from "@/lib/collect/learning";
import { shopWrite } from "@/lib/owner-api";
import { saveSettings } from "@/lib/store/settings";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/training { on } -> may this shop's corrected replies train the reply model (scripts/export-corrections.ts)? Owner only. */
export const POST = shopWrite(
  z.object({ on: z.boolean() }),
  async ({ on }) => {
    await saveSettings(tenantDb(), { trainingConsentAt: on ? new Date() : null });
    if (!on) await forgetCorrections(tenantDb());
    return { ok: true, message: on ? "Shukriya. Naam aur amount hata kar hi use hoga." : "Band kar diya. Jo seekhne ke liye rakha tha woh hata diya." };
  },
  { ownerOnly: true },
);
