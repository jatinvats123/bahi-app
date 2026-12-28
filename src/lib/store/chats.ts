import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import { keyedHash } from "../auth/secret";
import type { Db } from "../db/client";
import { chatLinks, chats, customers, type ChatRow } from "../db/schema";
import { tenantId } from "../tenant";

/**
 * Who a Telegram chat belongs to. Telegram does not show phone numbers, so nobody is recognised by
 * what they say: the owner makes a one-time link for a person, and the chat that opens it is theirs.
 */

const CODE_RE = /^[\w-]{32}$/;
/** The owner's link gives orders, so it is short-lived. A customer may take a few days. */
const OWNER_MS = 15 * 60_000;
const CUSTOMER_MS = 7 * 86_400_000;

const person = (customerId: string | null) => (customerId ? eq(chats.customerId, customerId) : isNull(chats.customerId));

/** The code for a t.me link. Null customer = the owner. Null when the customer is not this shop's. */
export async function createChatLink(db: Db, customerId: string | null): Promise<string | null> {
  if (customerId) {
    const [known] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, customerId), eq(customers.workspace, tenantId())));
    if (!known) return null;
  }
  const code = randomBytes(24).toString("base64url");
  await db.insert(chatLinks).values({ codeHash: keyedHash(code), workspace: tenantId(), customerId, expiresAt: new Date(Date.now() + (customerId ? CUSTOMER_MS : OWNER_MS)) });
  return code;
}

/** Use up a code. The same chat may send it twice (Telegram repeats a message we answered late), another chat may not. */
export async function redeemChatLink(db: Db, code: string, chat: { chatId: string; name: string }): Promise<ChatRow | null> {
  if (!CODE_RE.test(code)) return null;
  const [link] = await db
    .update(chatLinks)
    .set({ usedBy: chat.chatId })
    .where(and(eq(chatLinks.codeHash, keyedHash(code)), eq(chatLinks.workspace, tenantId()), gt(chatLinks.expiresAt, new Date()), or(isNull(chatLinks.usedBy), eq(chatLinks.usedBy, chat.chatId))))
    .returning();
  if (!link) return null;
  // One chat per person, and one person per chat.
  await db.delete(chats).where(and(eq(chats.workspace, tenantId()), person(link.customerId), ne(chats.chatId, chat.chatId)));
  const row = { customerId: link.customerId, name: chat.name, linkedAt: new Date() };
  const [saved] = await db.insert(chats).values({ workspace: tenantId(), chatId: chat.chatId, ...row }).onConflictDoUpdate({ target: [chats.workspace, chats.chatId], set: row }).returning();
  return saved ?? null;
}

export async function chatById(db: Db, chatId: string): Promise<ChatRow | null> {
  return (await db.select().from(chats).where(and(eq(chats.workspace, tenantId()), eq(chats.chatId, chatId))))[0] ?? null;
}

/** Null customer = the owner's own chat. */
export async function chatOf(db: Db, customerId: string | null): Promise<string | null> {
  return (await db.select({ id: chats.chatId }).from(chats).where(and(eq(chats.workspace, tenantId()), person(customerId))))[0]?.id ?? null;
}

export const listChats = (db: Db): Promise<ChatRow[]> => db.select().from(chats).where(eq(chats.workspace, tenantId()));

export async function removeChat(db: Db, customerId: string | null): Promise<void> {
  await db.delete(chats).where(and(eq(chats.workspace, tenantId()), person(customerId)));
}
