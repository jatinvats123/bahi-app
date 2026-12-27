import { z } from "zod";
import { shopRoute } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { shopWrite } from "@/lib/owner-api";
import { createInvite, listPeople, removeStaff } from "@/lib/store/shops";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** GET /api/people -> who works in this shop. */
export const GET = shopRoute(async () => Response.json({ people: await listPeople(tenantDb()) }, { headers: { "cache-control": "no-store" } }));

const Body = z.discriminatedUnion("do", [z.object({ do: z.literal("invite") }), z.object({ do: z.literal("remove"), userId: z.string() })]);

/** POST /api/people -> make a one-time staff link, or remove someone. Owner only. */
export const POST = shopWrite(
  Body,
  async (b) => {
    if (b.do === "invite") return { ok: true, message: "Link 7 din chalega, ek baar.", url: `${getEnv().BAHI_PUBLIC_URL.replace(/\/$/, "")}/login?invite=${await createInvite(tenantDb())}` };
    return (await removeStaff(tenantDb(), b.userId)) ? { ok: true, message: "Hata diya." } : { ok: false, message: "Ye staff nahi mila." };
  },
  { ownerOnly: true },
);
