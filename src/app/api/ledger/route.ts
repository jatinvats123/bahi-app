import { shopRoute } from "@/lib/auth/session";
import { getLedger } from "@/lib/data";

export const runtime = "nodejs";

/** GET /api/ledger -> the ledger from the database, as Invoices. */
export const GET = shopRoute(async () => {
  const ledger = await getLedger();
  return Response.json(ledger, { status: ledger.source === "unavailable" ? 502 : 200, headers: { "cache-control": "no-store" } });
});
