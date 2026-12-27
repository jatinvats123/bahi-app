import "server-only";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "../db/client";
import { members, shops } from "../db/schema";
import { getEnv } from "../env";
import { asTenant, FIRST_SHOP } from "../tenant";
import { getAuth } from "./auth";

/**
 * Who is asking and for which shop. The shop id comes only from here: session cookie -> user ->
 * members row. Nothing the browser sends can name a shop.
 */

export type Role = "owner" | "staff";
export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  shopId: string;
  /** 1 to 4 while the shop is being set up. */
  onboardingStep: number | null;
}
export interface SignedIn {
  userId: string;
  name: string;
  email: string;
  member: Member | null;
}

/** The public demo has no accounts: everyone sees the sample shop and nothing can be changed. */
const DEMO: SignedIn = { userId: "demo", name: "Demo", email: "", member: { userId: "demo", name: "Demo", email: "", role: "owner", shopId: FIRST_SHOP, onboardingStep: null } };

/** Once per request. */
export const getSignedIn = cache(async (): Promise<SignedIn | null> => {
  if (getEnv().DEMO_PUBLIC) return DEMO;
  const auth = await getAuth();
  const s = await auth.api.getSession({ headers: await headers() });
  if (!s) return null;
  const { id: userId, name, email } = s.user;
  const db = await getDb();
  const [m] = await db.select().from(members).innerJoin(shops, eq(shops.id, members.shopId)).where(eq(members.userId, userId));
  return { userId, name, email, member: m ? { userId, name, email, role: m.members.role, shopId: m.members.shopId, onboardingStep: m.shops.onboardingStep } : null };
});

/** For pages: run `render` for the visitor's shop, or send them to sign in or finish setting up. */
export async function shopPage<T>(render: (me: Member) => Promise<T>): Promise<T> {
  const who = await getSignedIn();
  if (!who) redirect(getEnv().LIVE_GUEST ? "/live" : "/login");
  if (!who.member || who.member.onboardingStep !== null) redirect("/onboarding");
  const me = who.member;
  return asTenant(me.shopId, () => render(me));
}

type Handler<C> = (request: Request, ctx: C, me: Member) => Promise<Response>;

/** For API routes: 401 without a session, 403 when the role is not enough, else run for that shop. */
export function shopRoute<C = unknown>(handler: Handler<C>, opts: { ownerOnly?: boolean } = {}) {
  return async (request: Request, ctx: C): Promise<Response> => {
    const me = (await getSignedIn())?.member;
    if (!me) return Response.json({ error: "Pehle sign in karein.", signIn: true }, { status: 401 });
    if (opts.ownerOnly && me.role !== "owner") return Response.json({ error: "Ye sirf owner kar sakte hain." }, { status: 403 });
    return asTenant(me.shopId, () => handler(request, ctx, me));
  };
}
