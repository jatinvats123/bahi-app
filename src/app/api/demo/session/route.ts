import { randomBytes } from "node:crypto";
import { getAuth } from "@/lib/auth/auth";
import { getDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { FIRST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/demo/session -> mock mode only: a fresh owner of the sample shop, signed in. The data is invented and lives in memory. */
export async function POST(): Promise<Response> {
  const env = getEnv();
  if (env.SWYTCH_MODE !== "mock" || env.DEMO_PUBLIC) return Response.json({ error: "not found" }, { status: 404 });
  const db = await getDb();
  const res = await (await getAuth()).api.signUpEmail({ body: { name: "Sample Owner", email: `sample-${randomBytes(6).toString("hex")}@example.com`, password: randomBytes(24).toString("base64url") }, asResponse: true });
  if (!res.ok) return res;
  const { user } = (await res.clone().json()) as { user: { id: string } };
  await db.insert(members).values({ userId: user.id, shopId: FIRST_SHOP, role: "owner" });
  return new Response(JSON.stringify({ message: "Sample dukaan khul gayi." }), { headers: res.headers });
}
