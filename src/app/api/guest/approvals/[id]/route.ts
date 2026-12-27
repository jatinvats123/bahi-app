import { z } from "zod";
import { newRunId } from "@/lib/agent/orchestrator";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { decideGuest } from "@/lib/guest";
import { readVisitor } from "@/lib/guest-visitor";
import { getApprovalStore } from "@/lib/guardrails/approvals";
import { getIntegrations } from "@/lib/integrations";
import { asTenant, GUEST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";

const BodySchema = z.object({ decision: z.enum(["approve", "deny"]) });

/** POST /api/guest/approvals/:id { decision } -> a visitor decides on their own demo link, nobody else's. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  const visitor = await readVisitor();
  if (!parsed.success || !visitor || !getEnv().LIVE_GUEST) return Response.json({ error: "Approval not found." }, { status: 404 });
  return asTenant(GUEST_SHOP, async () => {
  const record = await getApprovalStore().get(id);
  if (!record) return Response.json({ error: "Approval not found." }, { status: 404 });
  const r = await decideGuest(record, parsed.data.decision === "approve" ? "approved" : "denied", { runId: newRunId(), visitor, db: await getDb(), io: getIntegrations(), onEvent: () => undefined });
  return Response.json(r.ok ? { record: await getApprovalStore().get(id), message: r.message } : { error: r.message }, { status: r.ok ? 200 : 409 });
  });
}
