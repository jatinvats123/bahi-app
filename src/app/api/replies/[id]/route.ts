import { z } from "zod";
import { REPLY_LABELS } from "@/lib/collect/classify";
import { correctReply } from "@/lib/collect/replies";
import { getDb } from "@/lib/db/client";
import { getIntegrations } from "@/lib/integrations";
import { ownerWrite } from "@/lib/owner-api";

export const runtime = "nodejs";

const Body = z.object({ label: z.enum(REPLY_LABELS), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).refine((b) => b.label !== "promise" || b.date);

/** POST /api/replies/:id { label, date? } -> "you misread this one". Saved as labelled data. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return ownerWrite(request, Body, async ({ label, date }) => {
    const ok = await correctReply(await getDb(), getIntegrations(), id, label, date ?? null);
    return ok ? { ok, message: "Theek kar diya." } : { ok, message: "Ye jawab nahi mila." };
  });
}
