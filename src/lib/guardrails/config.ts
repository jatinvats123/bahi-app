import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { chats, customers, settings, shops } from "../db/schema";
import { getEnv } from "../env";
import { FIRST_SHOP, GUEST_SHOP, shopFromRows } from "../tenant";
import type { GuardrailConfig, ShopRules } from "./policies";

/**
 * What the policy file is built from: every shop's limits and customer list. This and the visitor
 * run count are the only reads across shops; the result goes to the kernel, never to a page.
 */
export async function guardrailConfig(db: Db): Promise<GuardrailConfig> {
  const env = getEnv();
  const base = { approvalThresholdInr: env.APPROVAL_THRESHOLD_INR, refundBlockThresholdInr: env.REFUND_BLOCK_THRESHOLD_INR, inrPerUsd: env.DEMO_INR_PER_USD, allowedRecipients: [], allowedNumbers: [], allowedChats: [], approvalMode: env.APPROVAL_MODE };
  const rows = await db.select().from(shops).leftJoin(settings, eq(settings.workspace, shops.id)).orderBy(shops.id);
  const people = await db.select({ shop: customers.workspace, email: customers.email, paypal: customers.paypalEmail, phone: customers.phone }).from(customers).orderBy(customers.id);
  const byShop = Map.groupBy(people, (p) => p.shop);
  const chatRows = await db.select({ shop: chats.workspace, id: chats.chatId }).from(chats).orderBy(chats.chatId);
  return {
    ...base,
    shops: rows.filter((r) => r.shops.id !== GUEST_SHOP && !r.shops.id.startsWith("demo_")).map((r): ShopRules => {
      const s = shopFromRows(r.shops.id, r.shops, r.settings ?? undefined);
      const mine = byShop.get(s.id) ?? [];
      return {
        id: s.id,
        approvalThresholdInr: s.approvalThresholdInr,
        refundBlockThresholdInr: s.refundBlockThresholdInr,
        allowedRecipients: [...mine.flatMap((c) => [c.email, c.paypal ?? ""]), s.email ?? ""].filter(Boolean),
        allowedNumbers: [...mine.flatMap((c) => c.phone ?? []), ...(s.id === FIRST_SHOP && env.OWNER_WHATSAPP ? [env.OWNER_WHATSAPP] : [])],
        allowedChats: chatRows.filter((c) => c.shop === s.id).map((c) => c.id),
      };
    }),
  };
}
