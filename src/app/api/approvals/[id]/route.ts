import { z } from "zod";
import { shopRoute } from "@/lib/auth/session";
import { DECIDE_PROBLEM, decideApproval } from "@/lib/store/approval-links";

export const runtime = "nodejs";

const BodySchema = z.object({ decision: z.enum(["approve", "deny"]) });

/**
 * POST /api/approvals/:id { decision: "approve" | "deny" } -> the owner's decision from the
 * Bahi dashboard. The waiting run picks it up within a second and continues or stops.
 * Only the owner may decide; staff get 403 before anything is looked up.
 */
export const POST = shopRoute<{ params: Promise<{ id: string }> }>(async (request, ctx, me) => {
  const { id } = await ctx.params;
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "decision approve ya deny hona chahiye" }, { status: 400 });
  const r = await decideApproval(id, parsed.data.decision === "approve" ? "approved" : "denied", me);
  if (!r.ok) return Response.json({ error: DECIDE_PROBLEM[r.reason], record: r.record ?? null }, { status: r.reason === "not_found" ? 404 : 409 });
  return Response.json({ record: r.record });
}, { ownerOnly: true });
