import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { customers, invoices } from "@/lib/db/schema";
import { guestCustomerId } from "@/lib/guest";
import { readVisitor } from "@/lib/guest-visitor";
import { toInvoice } from "@/lib/store/invoices";
import { GUEST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/guest/ledger -> this visitor's own demo invoices, newest first. */
export async function GET() {
  const visitor = await readVisitor();
  if (!visitor) return Response.json({ invoices: [] });
  const db = await getDb();
  const rows = await db
    .select()
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(and(eq(invoices.workspace, GUEST_SHOP), eq(invoices.customerId, guestCustomerId(visitor))))
    .orderBy(desc(invoices.createdAt))
    .limit(10);
  return Response.json({ invoices: rows.map((r) => toInvoice(r.invoices, r.customers)) }, { headers: { "cache-control": "no-store" } });
}
