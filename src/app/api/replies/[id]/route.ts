import { z } from "zod";
import { REPLY_LABELS } from "@/lib/collect/labels";
import { correctReply } from "@/lib/collect/replies";
import { getIntegrations } from "@/lib/integrations";
import { shopWrite } from "@/lib/owner-api";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

const Body = z.object({ label: z.enum(REPLY_LABELS), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).refine((b) => b.label !== "promise" || b.date);

/** POST /api/replies/:id { label, date? } -> "you misread this one". Saved as labelled data. */
export const POST = shopWrite(Body, async ({ label, date }, _me, ctx) => {
  const ok = await correctReply(tenantDb(), getIntegrations(), (await ctx.params).id, label, date ?? null);
  return ok ? { ok, message: "Theek kar diya." } : { ok, message: "Ye jawab nahi mila." };
});
