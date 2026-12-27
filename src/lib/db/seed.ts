import "server-only";
import { sql } from "drizzle-orm";
import { getInvoices } from "../fixtures";
import { FIRST_SHOP } from "../tenant";
import type { Db } from "./client";
import { createFirstShop } from "./first-shop";
import { invoices, payments, type StoredInvoiceStatus } from "./schema";

/** The sample shop for mock mode, from fixtures/, dates relative to `now`. */
export async function seedFixtures(db: Db, now: Date = new Date()): Promise<void> {
  await createFirstShop(db);
  const rows = getInvoices(now);
  await db.insert(invoices).values(
    rows.map((i) => ({
      id: i.id,
      workspace: FIRST_SHOP,
      customerId: i.clientId,
      description: i.description,
      amountPaise: i.amountInr * 100,
      paidPaise: i.status === "paid" ? i.amountInr * 100 : 0,
      issuedOn: i.issuedOn,
      dueOn: i.dueOn,
      paidOn: i.paidOn,
      lastReminderOn: i.lastReminderOn,
      status: (i.status === "overdue" ? "sent" : i.status) as StoredInvoiceStatus,
      referenceId: `mock-${i.id}`,
      intentKey: `mock-${i.id}`,
      provider: "razorpay" as const,
      providerId: `plink_mock_${i.id}`,
      payUrl: `https://rzp.io/i/mock-${i.id}`,
    })),
  );
  const paid = rows.filter((i) => i.status === "paid");
  await db.insert(payments).values(paid.map((i) => ({ id: `pay_mock_${i.id}`, invoiceId: i.id, provider: "razorpay", amountPaise: i.amountInr * 100, source: "webhook" as const, paidAt: new Date(`${i.paidOn}T12:00:00+05:30`) })));
}

/** Mock mode only: the sample shop back to its fixtures. Accounts and other shops stay. */
export async function reseedFixtures(db: Db, now?: Date): Promise<void> {
  const mine = sql`workspace = ${FIRST_SHOP}`;
  await db.execute(sql`delete from payments where invoice_id in (select id from invoices where ${mine})`);
  for (const t of ["approval_links", "invoices", "customers", "approvals", "jobs", "settings", "messages", "replies", "decisions", "actions", "connections", "runs", "receipts", "bulk_plans", "corrections", "provider_calls"]) await db.execute(sql`delete from ${sql.identifier(t)} where ${mine}`);
  await db.execute(sql`delete from events`);
  await seedFixtures(db, now);
}
