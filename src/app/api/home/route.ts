import { shopRoute } from "@/lib/auth/session";
import { getHome } from "@/lib/collect/home";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/home -> the owner's collections view: money due, promises, decisions and why. */
export const GET = shopRoute(async () => {
  try {
    return Response.json(await getHome(tenantDb()), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[home] database read failed", e);
    return Response.json({ error: "Ledger ka database nahi mila." }, { status: 502 });
  }
});
