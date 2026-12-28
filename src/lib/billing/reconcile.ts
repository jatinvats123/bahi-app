import "server-only";
import { and, desc, eq, gt, inArray, isNotNull, or, sql } from "drizzle-orm";
import { askOwner, billLine, getBill, recordAction } from "../collect/books";
import { SendError } from "../collect/send";
import type { Db } from "../db/client";
import { invoices, payments, type InvoiceRow } from "../db/schema";
import { formatINR } from "../format";
import type { Integrations, PaymentLink } from "../integrations/types";
import { applyPayment } from "../store/invoices";
import { GUEST_SHOP, tenantId } from "../tenant";
import { worthRetrying } from "./deliver-invoice";

/**
 * The hourly check: does the ledger say the same as Razorpay? A payment Razorpay shows as captured and
 * whose webhook never came is added through the same code as a webhook, once per payment id. Whatever
 * does not add up is shown to the owner and never guessed.
 */

const MOST = 100;

/** The payments to add, or what is wrong. Pure. */
export function compareLink(inv: Pick<InvoiceRow, "referenceId" | "amountPaise" | "currency" | "paidPaise" | "status">, link: PaymentLink, known: readonly { id: string; amountPaise: number }[]): { add: NonNullable<PaymentLink["payments"]> } | { wrong: string; code: string } {
  const rs = (p: number) => formatINR(p / 100);
  if ((link.referenceId && link.referenceId !== inv.referenceId) || link.currency !== inv.currency || link.amountPaise !== inv.amountPaise) return { code: "other", wrong: `Razorpay ka link ${rs(link.amountPaise)} ka hai, khate mein bill ${rs(inv.amountPaise)} ka` };
  const online = known.reduce((s, p) => s + p.amountPaise, 0);
  if (link.paidPaise < online) return { code: "less", wrong: `Khate mein ${rs(online)} online aaya likha hai, Razorpay ${rs(link.paidPaise)} dikhata hai` };
  if (link.paidPaise > online) {
    const add = (link.payments ?? []).filter((p) => p.status === "captured" && !known.some((k) => k.id === p.id));
    if (online + add.reduce((s, p) => s + p.amountPaise, 0) !== link.paidPaise) return { code: "sum", wrong: `Razorpay ${rs(link.paidPaise)} paid dikhata hai, par uske payment jodne par itna nahi banta` };
    return { add };
  }
  if ((link.status === "cancelled" || link.status === "expired") && inv.paidPaise === 0 && inv.status === "sent") return { code: "closed", wrong: "Is bill ka payment link band ho chuka hai, customer ab de nahi payega" };
  return { add: [] };
}

export async function reconcile(db: Db, io: Integrations, now = new Date()): Promise<{ checked: number; recovered: number; flagged: number }> {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const rows = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.workspace, tenantId()), eq(invoices.provider, "razorpay"), isNotNull(invoices.providerId), or(inArray(invoices.status, ["sent", "part_paid", "disputed"]), and(eq(invoices.status, "paid"), gt(invoices.updatedAt, since)))))
    .orderBy(desc(invoices.createdAt))
    .limit(MOST);
  const out = { checked: 0, recovered: 0, flagged: 0 };
  for (const inv of rows) {
    const link = await io.razorpay.getLink(inv.providerId!);
    if (!link.ok) {
      // Razorpay is down or not connected: stop here, the job tries again. One unknown link must not stop the rest.
      if (worthRetrying(link.error) || link.error.kind === "not_connected" || link.error.kind === "auth") throw new SendError(link.error);
      console.warn(`[reconcile] ${inv.id}: ${link.error.message}`);
      continue;
    }
    out.checked++;
    const known = await db.select({ id: payments.id, amountPaise: payments.amountPaise }).from(payments).where(and(eq(payments.invoiceId, inv.id), sql`${payments.source} <> 'owner'`));
    const r = compareLink(inv, link.value, known);
    const bill = await getBill(db, inv.id);
    if (!bill) continue;
    const ref = { customerId: inv.customerId, invoiceId: inv.id };
    if ("wrong" in r) {
      if (tenantId() === GUEST_SHOP) continue;
      if (await askOwner(db, { ...ref, kind: "mismatch", key: `mismatch:${inv.id}:${r.code}:${link.value.paidPaise}`, title: `Hisaab nahi mil raha: ${billLine(bill)}`, detail: `${r.wrong}. Bahi ne khate mein kuch nahi badla.` })) out.flagged++;
      continue;
    }
    for (const p of r.add) {
      const done = await applyPayment(db, { eventId: `check:${p.id}`, type: "payment_link.paid", referenceId: inv.referenceId, linkId: link.value.id, currency: link.value.currency, linkPaidPaise: link.value.paidPaise, payment: { id: p.id, amountPaise: p.amountPaise, method: p.method, paidAt: p.paidAt ? new Date(p.paidAt) : now }, payload: { from: "hourly check" } }, "check");
      if (done.result !== "applied") continue;
      out.recovered++;
      await recordAction(db, ref, { what: `Chhoota hua payment joda: ${bill.customer.name}, ${formatINR(p.amountPaise / 100)} (${inv.id})`, trigger: "Razorpay ki khabar nahi pahunchi thi", rule: "Har ghante Razorpay se milaan", result: "Khate mein likh diya, ek hi baar" });
    }
  }
  return out;
}
