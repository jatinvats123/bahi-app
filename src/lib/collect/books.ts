import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getClientDirectory } from "../clients";
import type { Db } from "../db/client";
import { actions, customers, decisions, invoices, type CustomerRow, type DecisionRow, type InvoiceRow } from "../db/schema";
import { getEnv } from "../env";
import { formatINR } from "../format";
import type { Workspace } from "../store/invoices";

/** Small shared reads and writes of the collections agent. */

export interface Bill {
  inv: InvoiceRow;
  customer: CustomerRow;
}

export async function getBill(db: Db, invoiceId: string): Promise<Bill | null> {
  const [r] = await db.select().from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where(eq(invoices.id, invoiceId));
  return r ? { inv: r.invoices, customer: r.customers } : null;
}

export async function openBills(db: Db, workspace: Workspace, customerId?: string): Promise<Bill[]> {
  const rows = await db
    .select()
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(and(eq(invoices.workspace, workspace), inArray(invoices.status, ["sent", "part_paid"]), customerId ? eq(invoices.customerId, customerId) : undefined))
    .orderBy(invoices.dueOn);
  return rows.map((r) => ({ inv: r.invoices, customer: r.customers }));
}

/** What is still to come, in rupees (foreign bills at the demo rate, like the rest of the ledger). */
export function leftInr(inv: Pick<InvoiceRow, "amountPaise" | "paidPaise" | "currency">): number {
  const minor = inv.amountPaise - inv.paidPaise;
  return inv.currency === "INR" ? minor / 100 : Math.round((minor / 100) * getEnv().DEMO_INR_PER_USD);
}

/** Phone and email come from the client directory, never from a message. */
export function contactOf(customer: CustomerRow): { name: string; email: string; phone: string | null } {
  const c = getClientDirectory().find((x) => x.id === customer.id);
  return { name: c?.contact || customer.contact || customer.name, email: c?.email ?? customer.email, phone: c?.phone ?? null };
}

/** The "Why?" line behind every action: what set it off, which rule applied, what came of it. */
export interface Why {
  what: string;
  trigger: string;
  rule: string;
  result: string;
}

export async function recordAction(db: Db, about: { workspace?: Workspace; customerId?: string | null; invoiceId?: string | null }, why: Why): Promise<void> {
  await db.insert(actions).values({ workspace: about.workspace ?? "owner", customerId: about.customerId ?? null, invoiceId: about.invoiceId ?? null, ...why });
}

export type NewDecision = Pick<DecisionRow, "kind" | "key" | "title" | "detail"> & Partial<Pick<DecisionRow, "customerId" | "invoiceId" | "replyId" | "payload" | "workspace">>;

/** Ask the owner something, once per key. Null when it was already asked. */
export async function askOwner(db: Db, d: NewDecision): Promise<DecisionRow | null> {
  const [row] = await db.insert(decisions).values({ id: `dec_${randomBytes(6).toString("hex")}`, ...d }).onConflictDoNothing().returning();
  return row ?? null;
}

export async function openDecisions(db: Db, workspace: Workspace = "owner"): Promise<DecisionRow[]> {
  return db.select().from(decisions).where(and(eq(decisions.workspace, workspace), eq(decisions.status, "open"))).orderBy(desc(decisions.createdAt));
}

/** Close questions that no longer need an answer (the reply was corrected, the bill was paid). */
export async function closeDecisions(db: Db, where: { replyId?: string; invoiceId?: string }, answer: string): Promise<void> {
  const match = where.replyId ? eq(decisions.replyId, where.replyId) : eq(decisions.invoiceId, where.invoiceId ?? "");
  await db.update(decisions).set({ status: "done", answer, decidedAt: new Date() }).where(and(match, eq(decisions.status, "open")));
}

export function billLine(b: Bill): string {
  return `${b.customer.name}, ${formatINR(leftInr(b.inv))} (${b.inv.id})`;
}
