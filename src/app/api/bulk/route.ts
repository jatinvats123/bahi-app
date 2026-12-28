import { z } from "zod";
import { previewBulk } from "@/lib/collect/bulk";
import { getIntegrations } from "@/lib/integrations";
import { shopWrite } from "@/lib/owner-api";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/bulk -> who would get a reminder, with what words, and who would not. Sends nothing. */
export const POST = shopWrite(z.object({}), async () => {
  const plan = await previewBulk(tenantDb(), getIntegrations());
  return plan.items.length ? { ok: true, message: "List taiyaar hai. Dekhkar confirm karein." } : { ok: true, message: "Koi late bill nahi hai." };
});
