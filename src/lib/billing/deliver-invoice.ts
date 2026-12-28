import "server-only";
import { contactOf, getBill, leftInr } from "../collect/books";
import { deliver, SendError, type Channel } from "../collect/send";
import { messageText, payButton } from "../collect/text";
import type { Db } from "../db/client";
import { getEnv } from "../env";
import { formatINR } from "../format";
import type { CallCtx, Integrations } from "../integrations/types";
import type { ExecError } from "../swytch/errors";
import { isTestLimit } from "./links";
import { addJob, updateInvoice } from "../store/invoices";
import { currentShop } from "../tenant";

/** Send the bill with its payment link to the customer, at most once, and mark it sent. Throws SendError. */
export async function deliverInvoice(db: Db, io: Integrations, invoiceId: string, now: Date, call?: CallCtx): Promise<{ channel: Channel; how: string }> {
  const bill = await getBill(db, invoiceId);
  if (!bill?.inv.payUrl) throw new SendError({ kind: "not_found", message: `${invoiceId} ka payment link nahi mila.` });
  const { inv, customer } = bill;
  const payUrl = bill.inv.payUrl;
  const to = contactOf(customer);
  const business = currentShop().name;
  const amountInr = leftInr(inv);
  const sent = await deliver(
    db,
    io,
    {
      key: `invoice:${inv.id}`,
      customerId: customer.id,
      invoiceId: inv.id,
      kind: "invoice",
      phone: to.phone,
      email: to.email,
      subject: `Invoice from ${business}: ${inv.description} (${formatINR(amountInr)})`,
      text: messageText("invoice", customer.language, { name: to.name, business, amountInr, work: inv.description, invoiceId: inv.id, dueOn: inv.dueOn, payUrl: inv.payUrl }),
      emailText: [`Namaste ${to.name},`, "", `${inv.description}: ${formatINR(amountInr)}, due ${inv.dueOn}.`, `Pay by UPI, card or netbanking: ${inv.payUrl}`, "", "Regards,", business].join("\n"),
      button: payButton(customer.language, payUrl),
      template: { "1": to.name, "2": formatINR(amountInr), "3": inv.id, "4": payUrl },
      templateSid: getEnv().TWILIO_INVOICE_TEMPLATE_SID ?? null,
    },
    now,
    call,
  );
  await updateInvoice(db, inv.id, { status: "sent" });
  return sent;
}

/** The provider is having trouble: worth trying again later. A rule, a wrong input or a missing account is not. */
export function worthRetrying(e: ExecError): boolean {
  if (isTestLimit(e)) return false;
  return e.kind === "timeout" || e.kind === "network" || e.retryable === true || (e.httpStatus ?? 0) >= 500 || e.httpStatus === 429;
}

const FIRST_RETRY_MS = 60_000;

/** Keep the bill's message in the queue. The worker sends it when the provider is back. */
export async function queueInvoice(db: Db, invoiceId: string): Promise<void> {
  await addJob(db, { kind: "invoice.deliver", key: `invoice:${invoiceId}`, payload: { invoiceId }, runAt: new Date(Date.now() + FIRST_RETRY_MS) });
}
