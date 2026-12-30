import "server-only";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { payments } from "../db/schema";
import { getEnv } from "../env";
import { formatINR } from "../format";
import type { Integrations } from "../integrations/types";
import { makeReceipt, receiptUrl } from "../receipts";
import { currentShop } from "../tenant";
import { contactOf, getBill, recordAction, type Bill } from "./books";
import { memories } from "./memory";
import { dayKey } from "./schedule";
import { canReach, deliver } from "./send";
import { messageText } from "./text";

/** A receipt for money that really arrived (webhook or hourly check). The same payment always gives the same one. */
export async function paymentReceipt(db: Db, io: Pick<Integrations, "mode">, bill: Bill, paymentId: string): Promise<string | null> {
  const [p] = await db.select().from(payments).where(and(eq(payments.id, paymentId), eq(payments.invoiceId, bill.inv.id)));
  if (!p) return null;
  const { inv } = bill;
  const left = inv.amountPaise - inv.paidPaise;
  return makeReceipt(db, {
    kind: "payment", title: `Payment received: ${formatINR(p.amountPaise / 100)}`, outcome: "received", mode: io.mode, at: p.paidAt.toISOString(), shop: currentShop().name,
    summary: left > 0 ? `${formatINR(left / 100)} is still open on this bill.` : "This bill is paid in full.", rule: null, exitCode: null, reached: null,
    steps: [{ text: p.source === "check" ? "Found by the hourly check with Razorpay" : "Confirmed by Razorpay with a signed message", ok: true }, { text: "Written in the ledger once", ok: true }],
    facts: [{ label: "Bill", value: inv.id }, { label: "For", value: inv.description }, { label: "Amount received", value: formatINR(p.amountPaise / 100) }, { label: "Payment id", value: p.id }, ...(p.method ? [{ label: "Paid by", value: p.method.toUpperCase() }] : [])],
  }, `payment:${p.id}`);
}

/** Thank the customer, with the receipt. Any time of day: they have just paid. */
export async function sendReceipt(db: Db, io: Integrations, job: { invoiceId: string; paymentId: string; amountPaise: number }, now: Date): Promise<void> {
  const bill = await getBill(db, job.invoiceId);
  const id = bill ? await paymentReceipt(db, io, bill, job.paymentId) : null;
  if (!bill || !id) return;
  const to = contactOf(bill.customer);
  const sid = getEnv().TWILIO_RECEIPT_TEMPLATE_SID ?? null;
  if (!(await canReach(db, io, to, sid, now))) return;
  const url = receiptUrl(id);
  const amountInr = job.amountPaise / 100;
  const sent = await deliver(db, io, {
    key: `receipt:${job.paymentId}`, customerId: bill.customer.id, invoiceId: bill.inv.id, kind: "receipt", phone: to.phone, email: to.email,
    prefer: (await memories(db, dayKey(now))).get(bill.customer.id)?.channel ?? undefined,
    subject: `Payment received: ${formatINR(amountInr)} (${bill.inv.id})`,
    text: messageText("receipt", bill.customer.language, { name: to.name, business: currentShop().name, amountInr, work: bill.inv.description, invoiceId: bill.inv.id, dueOn: bill.inv.dueOn, payUrl: null, receiptUrl: url }),
    button: { text: { hinglish: "See the receipt", english: "See the receipt", hindi: "रसीद देखें" }[bill.customer.language], url },
    template: { "1": to.name, "2": formatINR(amountInr), "3": bill.inv.id, "4": url }, templateSid: sid,
  }, now);
  await recordAction(db, { customerId: bill.customer.id, invoiceId: bill.inv.id }, { what: `Raseed bheji: ${bill.customer.name}, ${formatINR(amountInr)}`, trigger: "Payment aaya", rule: "Har pakke payment par ek raseed", result: `${sent.how} se bheji` });
}
