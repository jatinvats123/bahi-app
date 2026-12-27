import { answerDecision, AnswerSchema } from "@/lib/collect/decide";
import { getDb } from "@/lib/db/client";
import { getIntegrations } from "@/lib/integrations";
import { runJobsSoon } from "@/lib/jobs";
import { ownerWrite } from "@/lib/owner-api";

export const runtime = "nodejs";

/** POST /api/decisions/:id -> the owner answers one open question. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return ownerWrite(request, AnswerSchema, async (answer) => {
    const r = await answerDecision(await getDb(), getIntegrations(), id, answer);
    if (r.ok) runJobsSoon();
    return r;
  });
}
