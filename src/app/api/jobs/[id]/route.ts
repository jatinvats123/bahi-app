import { z } from "zod";
import { runJobsSoon } from "@/lib/jobs";
import { shopWrite } from "@/lib/owner-api";
import { retryJob } from "@/lib/status";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/jobs/:id { retry: true } -> try a failed job again now. Owner only. */
export const POST = shopWrite(
  z.object({ retry: z.literal(true) }),
  async (_b, _me, ctx) => {
    const id = Number((await ctx.params).id);
    const ok = Number.isInteger(id) && (await retryJob(tenantDb(), id));
    if (ok) runJobsSoon();
    return ok ? { ok, message: "Dobara koshish kar rahe hain." } : { ok, message: "Ye kaam nahi mila." };
  },
  { ownerOnly: true },
);
