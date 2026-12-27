import { z } from "zod";
import { rollBack } from "@/lib/collect/learning";
import { shopWrite } from "@/lib/owner-api";
import { FIRST_SHOP, tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/model { slot } -> back to the reply model used before. The models belong to the install, so only its own shop's owner may. */
export const POST = shopWrite(
  z.object({ slot: z.enum(["first", "backup"]) }),
  async ({ slot }, me) => {
    if (me.shopId !== FIRST_SHOP) return { ok: false, message: "Ye sirf Bahi chalane wale kar sakte hain." };
    return (await rollBack(tenantDb(), slot)) ? { ok: true, message: "Pichhla model wapas aa gaya." } : { ok: false, message: "Pichhla model koi nahi hai." };
  },
  { ownerOnly: true },
);
