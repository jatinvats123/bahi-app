import { answerDecision, AnswerSchema } from "@/lib/collect/decide";
import { getIntegrations } from "@/lib/integrations";
import { runJobsSoon } from "@/lib/jobs";
import { shopWrite } from "@/lib/owner-api";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/decisions/:id -> answer one open question. Staff may only explain an unclear reply. */
export const POST = shopWrite(AnswerSchema, async (answer, me, ctx) => {
  const r = await answerDecision(tenantDb(), getIntegrations(), (await ctx.params).id, answer, { role: me.role });
  if (r.ok) runJobsSoon();
  return r;
});
