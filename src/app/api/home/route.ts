import { getHome } from "@/lib/collect/home";
import { getDb } from "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/home -> the owner's collections view: money due, promises, decisions and why. */
export async function GET() {
  try {
    return Response.json(await getHome(await getDb()), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[home] database read failed", e);
    return Response.json({ error: "Ledger ka database nahi mila." }, { status: 502 });
  }
}
