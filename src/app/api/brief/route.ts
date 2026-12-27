import { computeBrief } from "@/lib/brief";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/brief -> right-rail numbers (to receive, overdue, received today) from the ledger. */
export async function GET() {
  try {
    const brief = await computeBrief(await getDb(), { mode: getEnv().SWYTCH_MODE });
    return Response.json(brief, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[brief] database read failed", e);
    return Response.json({ error: "Ledger ka database nahi mila." }, { status: 502 });
  }
}
