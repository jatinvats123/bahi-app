import { z } from "zod";
import { syncPolicies } from "@/lib/guardrails/sync";
import { getIntegrations } from "@/lib/integrations";
import { shopWrite } from "@/lib/owner-api";
import { createChatLink, removeChat } from "@/lib/store/chats";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

const Body = z.object({ do: z.enum(["link", "remove"]), customerId: z.string().nullable() });

/** POST /api/telegram -> make a one-time link that joins a Telegram chat to the owner (null) or a customer, or take it away. Owner only. */
export const POST = shopWrite(
  Body,
  async ({ do: what, customerId }) => {
    const db = tenantDb();
    if (what === "remove") {
      await removeChat(db, customerId);
      await syncPolicies(db);
      return { ok: true, message: "Hata diya." };
    }
    const bot = await getIntegrations().telegram.bot();
    if (!bot.ok) return { ok: false, message: "Telegram se jawab nahi aaya. Thodi der baad dobara koshish karein." };
    const code = await createChatLink(db, customerId);
    return code ? { ok: true, message: customerId ? "Link 7 din chalega, ek baar." : "Link 15 minute chalega, ek baar.", url: `https://t.me/${bot.value.username}?start=${code}` } : { ok: false, message: "Ye customer nahi mila." };
  },
  { ownerOnly: true },
);
