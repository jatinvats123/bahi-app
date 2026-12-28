import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { actions, customers, decisions, invoices, type CustomerRow, type DecisionRow, type InvoiceRow } from "../db/schema";
import { getEnv } from "../env";
import { formatINR } from "../format";
import { tenantId } from "../tenant";

/** Small shared reads and writes of the collections agent. */

export interface Bill {
  inv: InvoiceRow;
  customer: CustomerRow;
}

export async function getBill(db: Db, invoiceId: string): Promise<Bill | null> {
  const [r] = await db.select().from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where(and(eq(invoices.id, invoiceId), eq(invoices.workspace, tenantId())));
  return r ? { inv: r.invoices, customer: r.customers } : null;
}

export async function openBills(db: Db, customerId?: string): Promise<Bill[]> {
  const rows = await db
    .select()
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(and(eq(invoices.workspace, tenantId()), inArray(invoices.status, ["sent", "part_paid"]), customerId ? eq(invoices.customerId, customerId) : undefined))
    .orderBy(invoices.dueOn);
  return rows.map((r) => ({ inv: r.invoices, customer: r.customers }));
}

/** What is still to come, in rupees (foreign bills at the demo rate, like the rest of the ledger). */
export function leftInr(inv: Pick<InvoiceRow, "amountPaise" | "paidPaise" | "currency">): number {
  const minor = inv.amountPaise - inv.paidPaise;
  return inv.currency === "INR" ? minor / 100 : Math.round((minor / 100) * getEnv().DEMO_INR_PER_USD);
}

/** Phone and email come from the customer list, never from a message. */
export function contactOf(customer: CustomerRow): { customerId: string; name: string; email: string; phone: string | null } {
  return { customerId: customer.id, name: customer.contact || customer.name, email: customer.email, phone: customer.phone };
}

/** The "Why?" line behind every action: what set it off, which rule applied, what came of it. */
export interface Why {
  what: string;
  trigger: string;
  rule: string;
  result: string;
}

export async function recordAction(db: Db, about: { customerId?: string | null; invoiceId?: string | null }, why: Why): Promise<void> {
  await db.insert(actions).values({ workspace: tenantId(), customerId: about.customerId ?? null, invoiceId: about.invoiceId ?? null, ...why });
}

export type NewDecision = Pick<DecisionRow, "kind" | "key" | "title" | "detail"> & Partial<Pick<DecisionRow, "customerId" | "invoiceId" | "replyId" | "payload">>;

/** Ask the owner something, once per key. Null when it was already asked. */
export async function askOwner(db: Db, d: NewDecision): Promise<DecisionRow | null> {
  const [row] = await db.insert(decisions).values({ id: `dec_${randomBytes(6).toString("hex")}`, workspace: tenantId(), ...d }).onConflictDoNothing().returning();
  return row ?? null;
}

export async function openDecisions(db: Db): Promise<DecisionRow[]> {
  return db.select().from(decisions).where(and(eq(decisions.workspace, tenantId()), eq(decisions.status, "open"))).orderBy(desc(decisions.createdAt));
}

/** Close questions that no longer need an answer (the reply was corrected, the bill was paid). */
export async function closeDecisions(db: Db, where: { replyId?: string; invoiceId?: string }, answer: string): Promise<void> {
  const match = where.replyId ? eq(decisions.replyId, where.replyId) : eq(decisions.invoiceId, where.invoiceId ?? "");
  await db.update(decisions).set({ status: "done", answer, decidedAt: new Date() }).where(and(match, eq(decisions.workspace, tenantId()), eq(decisions.status, "open")));
}

export function billLine(b: Bill): string {
  return `${b.customer.name}, ${formatINR(leftInr(b.inv))} (${b.inv.id})`;
}
