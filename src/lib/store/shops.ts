import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, notLike } from "drizzle-orm";
import { keyedHash, open, seal } from "../auth/secret";
import type { Db } from "../db/client";
import { invites, members, shops, user, type ShopRow } from "../db/schema";
import { getEnv } from "../env";
import { FIRST_SHOP, tenantId } from "../tenant";

/** Shops, the people in them and their webhook secret. */

export interface BusinessDetails {
  name: string;
  phone?: string | null;
  city?: string;
  gstin?: string | null;
}

/** A new shop with this person as its owner. Null when they already belong to one. */
export async function createShop(db: Db, person: { userId: string; email: string }, d: BusinessDetails): Promise<string | null> {
  return db.transaction(async (tx) => {
    const id = `shop_${randomBytes(8).toString("hex")}`;
    await tx.insert(shops).values({ id, name: d.name, email: person.email, phone: d.phone ?? null, city: d.city ?? "", gstin: d.gstin ?? null, webhookSecret: seal(randomBytes(24).toString("base64url"), id), onboardingStep: 2 });
    const joined = await tx.insert(members).values({ userId: person.userId, shopId: id, role: "owner" }).onConflictDoNothing().returning({ id: members.userId });
    if (!joined.length) {
      await tx.delete(shops).where(eq(shops.id, id));
      return null;
    }
    return id;
  });
}

export async function getShopRow(db: Db): Promise<ShopRow | null> {
  return (await db.select().from(shops).where(eq(shops.id, tenantId())))[0] ?? null;
}

export async function updateShop(db: Db, patch: Partial<Omit<ShopRow, "id" | "createdAt" | "webhookSecret">>): Promise<void> {
  await db.update(shops).set(patch).where(eq(shops.id, tenantId()));
}

/** What Razorpay must sign this shop's webhooks with. The first shop keeps RAZORPAY_WEBHOOK_SECRET. */
export async function webhookSecretOf(db: Db, shopId: string): Promise<string | null> {
  if (shopId === FIRST_SHOP) return getEnv().RAZORPAY_WEBHOOK_SECRET ?? null;
  const [row] = await db.select({ sealed: shops.webhookSecret }).from(shops).where(eq(shops.id, shopId));
  return row?.sealed ? open(row.sealed, shopId) : null;
}

export async function listPeople(db: Db): Promise<{ userId: string; name: string; email: string; role: "owner" | "staff" }[]> {
  return db.select({ userId: members.userId, name: user.name, email: user.email, role: members.role }).from(members).innerJoin(user, eq(user.id, members.userId)).where(eq(members.shopId, tenantId())).orderBy(members.createdAt);
}

export async function removeStaff(db: Db, userId: string): Promise<boolean> {
  return (await db.delete(members).where(and(eq(members.userId, userId), eq(members.shopId, tenantId()), eq(members.role, "staff"))).returning({ id: members.userId })).length > 0;
}

const INVITE_DAYS = 7;

/** The link is shown once; only its hash is kept. */
export async function createInvite(db: Db): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await db.insert(invites).values({ tokenHash: keyedHash(token), shopId: tenantId(), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) });
  return token;
}

/** Join as staff. The invite decides the shop, so nothing the browser sends can name one. */
export async function joinShop(db: Db, userId: string, token: string): Promise<"joined" | "bad_invite" | "already_member"> {
  return db.transaction(async (tx) => {
    const [i] = await tx.update(invites).set({ usedAt: new Date() }).where(and(eq(invites.tokenHash, keyedHash(token)), isNull(invites.usedAt), gt(invites.expiresAt, new Date()))).returning();
    if (!i) return "bad_invite";
    const joined = await tx.insert(members).values({ userId, shopId: i.shopId, role: "staff" }).onConflictDoNothing().returning({ id: members.userId });
    if (joined.length) return "joined";
    await tx.update(invites).set({ usedAt: null }).where(eq(invites.tokenHash, i.tokenHash));
    return "already_member";
  });
}

/** Every shop the job worker looks after. */
export async function allShopIds(db: Db): Promise<string[]> {
  return (await db.select({ id: shops.id }).from(shops).where(and(ne(shops.id, "guest"), notLike(shops.id, "demo\\_%"))).orderBy(shops.createdAt)).map((s) => s.id);
}
