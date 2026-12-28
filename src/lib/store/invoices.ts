import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers, events, invoices, jobs, payments, type CustomerRow, type InvoiceRow, type StoredInvoiceStatus } from "../db/schema";
import { getEnv } from "../env";
import { istDateKey } from "../format";
import type { Client, Invoice } from "../ledger";
import { raiseAlert } from "../guardrails/alerts";
import { currentTrigger } from "../guardrails/trigger";
import { FIRST_SHOP, GUEST_SHOP, tenantId } from "../tenant";

/**
 * The ledger. Every read and write of an invoice or payment goes through here, and every query
 * names the current shop (tenantId()), so an id from another shop finds nothing.
 * Money is marked received in exactly two places: applyPayment (a verified webhook, or the same
 * payment found by the hourly check with Razorpay) and markPaidByOwner. Nothing else sets paidPaise or the paid statuses.
 */

export type Provider = InvoiceRow["provider"];

/** INR goes to Razorpay, every other currency to PayPal. */
export function providerFor(currency: string): Provider {
  return currency === "INR" ? "razorpay" : "paypal";
}

/** Rupees to the invoice currency's minor units. */
export function toMinor(amountInr: number, currency: string): number {
  return Math.round(currency === "INR" ? amountInr * 100 : (amountInr / getEnv().DEMO_INR_PER_USD) * 100);
}

function toInr(minor: number, currency: string): number {
  return currency === "INR" ? minor / 100 : Math.round((minor / 100) * getEnv().DEMO_INR_PER_USD);
}

/** This invoice, only if it belongs to the current shop. */
const mine = (id: string) => and(eq(invoices.id, id), eq(invoices.workspace, tenantId()));

/** Row -> what pages and the agent see. This is the only place "overdue" exists. */
export function toInvoice(row: InvoiceRow, customer: Pick<CustomerRow, "name" | "email">, now: Date = new Date()): Invoice {
  const late = (row.status === "sent" || row.status === "part_paid") && row.dueOn < istDateKey(now);
  return {
    id: row.id,
    clientId: row.customerId,
    clientName: customer.name,
    clientEmail: customer.email,
    description: row.description,
    amountInr: toInr(row.amountPaise, row.currency),
    paidInr: toInr(row.paidPaise, row.currency),
    status: late ? "overdue" : row.status,
    issuedOn: row.issuedOn,
    dueOn: row.dueOn,
    paidOn: row.paidOn,
    lastReminderOn: row.lastReminderOn,
    payUrl: row.payUrl,
    provider: row.provider,
    providerId: row.providerId,
  };
}

export async function listInvoices(db: Db, opts: { limit?: number; now?: Date } = {}): Promise<Invoice[]> {
  const rows = await db
    .select()
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(eq(invoices.workspace, tenantId()))
    .orderBy(desc(invoices.issuedOn), desc(invoices.createdAt), desc(invoices.id))
    .limit(opts.limit ?? 200);
  return rows.map((r) => toInvoice(r.invoices, r.customers, opts.now));
}

export async function getInvoiceRow(db: Db, id: string): Promise<InvoiceRow | null> {
  return (await db.select().from(invoices).where(mine(id)))[0] ?? null;
}

export async function getInvoice(db: Db, id: string, now?: Date): Promise<Invoice | null> {
  const [r] = await db.select().from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where(mine(id));
  return r ? toInvoice(r.invoices, r.customers, now) : null;
}

export async function paymentsOf(db: Db, invoiceId: string) {
  const rows = await db.select().from(payments).innerJoin(invoices, eq(invoices.id, payments.invoiceId)).where(mine(invoiceId)).orderBy(payments.paidAt);
  return rows.map((r) => r.payments);
}

export interface NewInvoice {
  client: Client;
  description: string;
  amountInr: number;
  issuedOn: string;
  dueOn: string;
  intentKey: string;
}

/**
 * Claim this intent. "exists": already sent, paid or waiting, so do nothing. "draft": an earlier
 * try did not finish, so carry on with the same reference. "new": a fresh draft.
 * The lock makes two identical commands at the same moment get one row, not two.
 */
export async function reserveInvoice(db: Db, input: NewInvoice): Promise<{ state: "new" | "draft" | "exists"; row: InvoiceRow }> {
  const workspace = tenantId();
  const { client } = input;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${workspace}:${input.intentKey}`}))`);
    const same = await tx.select().from(invoices).where(and(eq(invoices.workspace, workspace), eq(invoices.intentKey, input.intentKey))).orderBy(desc(invoices.createdAt));
    const latest = same[0];
    if (latest && latest.status !== "cancelled") return { state: latest.status === "draft" ? "draft" : "exists", row: latest };
    const contact = { name: client.name, contact: client.contact, email: client.email, currency: client.currency };
    await tx.insert(customers).values({ id: client.id, workspace, ...contact }).onConflictDoUpdate({ target: customers.id, set: contact, setWhere: eq(customers.workspace, workspace) });
    const [row] = await tx
      .insert(invoices)
      .values({
        id: `INV-${randomBytes(4).toString("hex").toUpperCase()}`,
        workspace,
        customerId: client.id,
        description: input.description,
        amountPaise: toMinor(input.amountInr, client.currency),
        currency: client.currency,
        issuedOn: input.issuedOn,
        dueOn: input.dueOn,
        referenceId: same.length ? `${input.intentKey}-${same.length + 1}` : input.intentKey,
        intentKey: input.intentKey,
        provider: providerFor(client.currency),
      })
      .returning();
    return { state: "new", row: row! };
  });
}

/** Everything except money: link, status before payment, reminder date. */
export async function updateInvoice(db: Db, id: string, patch: Partial<Pick<InvoiceRow, "providerId" | "payUrl" | "lastReminderOn" | "acceptedOn" | "dueOn" | "stage" | "pauseReason" | "promisedOn" | "plan" | "termsAgreed">> & { status?: Exclude<StoredInvoiceStatus, "paid" | "part_paid"> }): Promise<void> {
  const { status, ...rest } = patch;
  await db.update(invoices).set({ ...rest, updatedAt: new Date() }).where(mine(id));
  // A payment can land while the run is still working: never move a paid invoice back.
  if (status) await db.update(invoices).set({ status }).where(and(mine(id), sql`${invoices.paidPaise} = 0`));
}

export interface PaymentEvent {
  eventId: string;
  type: string;
  referenceId: string | null;
  linkId: string;
  currency: string;
  /** What the provider says has been paid on the link in total. */
  linkPaidPaise: number;
  payment: { id: string; amountPaise: number; method: string | null; paidAt: Date } | null;
  payload: unknown;
}

export type ApplyResult = "applied" | "duplicate" | "ignored" | "unknown_invoice" | "mismatch";

/**
 * One verified webhook, in one transaction: remember the event id, add the payment, update the
 * invoice. A repeated event id or payment id changes nothing.
 */
export async function applyPayment(db: Db, e: PaymentEvent, source: "webhook" | "check" = "webhook"): Promise<{ result: ApplyResult; invoiceId: string | null }> {
  const workspace = tenantId();
  // Event ids are unique per Razorpay account, so another shop's account must not be able to use one up.
  const eventId = workspace === FIRST_SHOP || workspace === GUEST_SHOP ? e.eventId : `${workspace}:${e.eventId}`;
  return db.transaction(async (tx) => {
    const fresh = await tx.insert(events).values({ id: eventId, source: "razorpay", type: e.type, payload: e.payload }).onConflictDoNothing().returning({ id: events.id });
    if (!fresh.length) return { result: "duplicate", invoiceId: null };
    const [inv] = e.referenceId ? await tx.select().from(invoices).where(and(eq(invoices.referenceId, e.referenceId), eq(invoices.workspace, workspace))).for("update") : [];
    if (!inv) return { result: "unknown_invoice", invoiceId: null };
    await tx.update(events).set({ invoiceId: inv.id }).where(eq(events.id, eventId));
    if (inv.currency !== e.currency || (inv.providerId && inv.providerId !== e.linkId)) return { result: "mismatch", invoiceId: inv.id };

    if (e.type === "payment_link.cancelled") {
      if (inv.paidPaise === 0) await tx.update(invoices).set({ status: "cancelled", updatedAt: new Date() }).where(eq(invoices.id, inv.id));
      return { result: "applied", invoiceId: inv.id };
    }
    if (!e.payment) return { result: "ignored", invoiceId: inv.id };

    await tx
      .insert(payments)
      .values({ id: e.payment.id, invoiceId: inv.id, provider: "razorpay", amountPaise: e.payment.amountPaise, method: e.payment.method, source, paidAt: e.payment.paidAt })
      .onConflictDoNothing();
    const [total] = await tx.select({ paid: sql<string>`coalesce(sum(${payments.amountPaise}), 0)` }).from(payments).where(eq(payments.invoiceId, inv.id));
    // Webhooks can arrive late or out of order, so trust the larger of our sum and the link's own total.
    await settle(tx as unknown as Db, inv, Math.max(Number(total?.paid ?? 0), e.linkPaidPaise), e.payment.paidAt);
    await tx.insert(jobs).values({ workspace: inv.workspace, kind: "payment.confirm", key: `confirm:${e.payment.id}`, payload: { invoiceId: inv.id, linkId: e.linkId, paymentId: e.payment.id, amountPaise: e.payment.amountPaise } }).onConflictDoNothing();
    return { result: "applied", invoiceId: inv.id };
  });
}

async function settle(tx: Db, inv: InvoiceRow, paidPaise: number, at: Date): Promise<void> {
  const full = paidPaise >= inv.amountPaise;
  const status = inv.status === "disputed" ? "disputed" : full ? "paid" : "part_paid";
  await tx
    .update(invoices)
    .set({ paidPaise, status, paidOn: full ? (inv.paidOn ?? istDateKey(at)) : null, updatedAt: new Date() })
    .where(eq(invoices.id, inv.id));
}

/** The customer says the bill is wrong. Works on a part-paid bill too, which updateInvoice would leave alone. */
export async function setDisputed(db: Db, id: string, disputed: boolean): Promise<void> {
  const [inv] = await db.select().from(invoices).where(mine(id));
  if (!inv || (disputed ? inv.status !== "sent" && inv.status !== "part_paid" : inv.status !== "disputed")) return;
  const status = disputed ? "disputed" : inv.paidPaise >= inv.amountPaise ? "paid" : inv.paidPaise > 0 ? "part_paid" : "sent";
  await db.update(invoices).set({ status, updatedAt: new Date() }).where(and(mine(id), eq(invoices.status, inv.status)));
}

/** The owner says the money came (cash, bank transfer). Records `amountPaise`, or the rest of the bill, as paid. */
export async function markPaidByOwner(db: Db, id: string, at: Date = new Date(), amountPaise?: number): Promise<{ changed: boolean } | null> {
  const out = await db.transaction(async (tx) => {
    const [inv] = await tx.select().from(invoices).where(mine(id)).for("update");
    if (!inv) return null;
    const open = inv.amountPaise - inv.paidPaise;
    const rest = Math.min(open, amountPaise ?? open);
    if (rest <= 0) return { changed: false };
    await tx.insert(payments).values({ id: `owner_${randomBytes(6).toString("hex")}`, invoiceId: id, provider: inv.provider, amountPaise: rest, method: "owner", source: "owner", paidAt: at });
    await settle(tx as unknown as Db, inv, inv.paidPaise + rest, at);
    return { changed: true };
  });
  // A wrong number is a typing mistake. The number of a bill that exists in another shop is not.
  if (!out && (await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, id))).length) {
    await raiseAlert({ what: "Mark another shop's bill as paid", rule: "bahi-one-shop-only", by: "bahi", reason: "This bill belongs to another shop, so nothing was changed or shown.", ...(currentTrigger() ? {} : { source: "A signed-in person of this shop", input: id }) });
  }
  return out;
}

export async function recordRefund(db: Db, paymentId: string, amountPaise: number): Promise<void> {
  const own = db.select({ id: invoices.id }).from(invoices).where(eq(invoices.workspace, tenantId()));
  await db.update(payments).set({ refundedPaise: sql`${payments.refundedPaise} + ${amountPaise}` }).where(and(eq(payments.id, paymentId), inArray(payments.invoiceId, own)));
}

interface NewJob {
  kind: string;
  key: string;
  payload: unknown;
  runAt?: Date;
}

/** Queue a job whose key may be used only once, ever (reminders, the daily summary). False = already there. */
export async function addJobOnce(db: Db, job: NewJob): Promise<boolean> {
  return (await db.insert(jobs).values({ ...job, workspace: tenantId() }).onConflictDoNothing().returning({ id: jobs.id })).length > 0;
}

export async function addJob(db: Db, job: NewJob): Promise<void> {
  await db.insert(jobs).values({ ...job, workspace: tenantId() }).onConflictDoUpdate({ target: jobs.key, set: { status: "queued", runAt: job.runAt ?? new Date(), payload: job.payload, attempts: 0 } });
}
