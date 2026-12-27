import { shopRoute } from "@/lib/auth/session";
import { computeBrief } from "@/lib/brief";
import { getEnv } from "@/lib/env";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/brief -> right-rail numbers (to receive, overdue, received today) from the ledger. */
export const GET = shopRoute(async () => {
  try {
    const brief = await computeBrief(tenantDb(), { mode: getEnv().SWYTCH_MODE });
    return Response.json(brief, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[brief] database read failed", e);
    return Response.json({ error: "Ledger ka database nahi mila." }, { status: 502 });
  }
});
