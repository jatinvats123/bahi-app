import "server-only";
import { sql } from "drizzle-orm";
import { getClientDirectory } from "../clients";
import { getInvoices } from "../fixtures";
import type { Db } from "./client";
import { customers, invoices, payments, type StoredInvoiceStatus } from "./schema";

/** Fill an empty (mock) database from fixtures/, dates relative to `now`. */
export async function seedFixtures(db: Db, now: Date = new Date()): Promise<void> {
  await db.insert(customers).values(getClientDirectory().map((c) => ({ id: c.id, name: c.name, contact: c.contact, email: c.email, currency: c.currency })));
  const rows = getInvoices(now);
  await db.insert(invoices).values(
    rows.map((i) => ({
      id: i.id,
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

/** Mock mode only: back to the fixtures. */
export async function reseedFixtures(db: Db, now?: Date): Promise<void> {
  await db.execute(sql`truncate table payments, invoices, customers, events, approvals, jobs, settings, messages, replies, decisions, actions restart identity cascade`);
  await seedFixtures(db, now);
}
