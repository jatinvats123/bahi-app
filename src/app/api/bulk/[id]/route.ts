import { z } from "zod";
import { confirmBulk, dropBulk } from "@/lib/collect/bulk";
import { getIntegrations } from "@/lib/integrations";
import { runJobsSoon } from "@/lib/jobs";
import { shopWrite } from "@/lib/owner-api";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/bulk/:id { include: [invoiceId] } -> send to exactly these. { drop: true } throws the list away. Owner only. */
export const POST = shopWrite(
  z.union([z.object({ include: z.array(z.string().max(40)).max(500) }), z.object({ drop: z.literal(true) })]),
  async (b, _me, ctx) => {
    const { id } = await ctx.params;
    if ("drop" in b) {
      await dropBulk(tenantDb(), id);
      return { ok: true, message: "List hata di. Kuch nahi bheja." };
    }
    const r = await confirmBulk(tenantDb(), getIntegrations(), id, b.include);
    if (r.ok) runJobsSoon();
    return r;
  },
  { ownerOnly: true },
);
