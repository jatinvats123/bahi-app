import { z } from "zod";
import { shopWrite } from "@/lib/owner-api";
import { DECIDE_PROBLEM, decideByLink } from "@/lib/store/approval-links";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/approvals/link/:token { decision } -> decide through the one-time WhatsApp link, signed in as the owner. */
export const POST = shopWrite(
  z.object({ decision: z.enum(["approve", "deny"]) }),
  async ({ decision }, me, ctx) => {
    const { token } = (await ctx.params) as unknown as { token: string };
    const r = await decideByLink(tenantDb(), token, decision === "approve" ? "approved" : "denied", me);
    return r.ok ? { ok: true, message: "Faisla likh liya." } : { ok: false, message: DECIDE_PROBLEM[r.reason] };
  },
  { ownerOnly: true },
);
