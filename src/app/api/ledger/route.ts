import { getLedger } from "@/lib/data";

export const runtime = "nodejs";

/** GET /api/ledger -> the ledger from the database, as Invoices. */
export async function GET() {
  const ledger = await getLedger();
  return Response.json(ledger, { status: ledger.source === "unavailable" ? 502 : 200, headers: { "cache-control": "no-store" } });
}
