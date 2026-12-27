import { z } from "zod";
import { istDateKey } from "./format";

/**
 * Ledger domain types as the pages and the agent see them. The books live in Postgres
 * (src/lib/db); "overdue" is worked out from dueOn when a row is read, never stored.
 */

export const INVOICE_STATUSES = ["draft", "awaiting_approval", "sent", "part_paid", "overdue", "paid", "disputed", "cancelled"] as const;
export const InvoiceStatusSchema = z.enum(INVOICE_STATUSES);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const ClientSchema = z.object({
  id: z.string(),
  name: z.string(),
  contact: z.string(),
  /** Where invoices and reminders go. Empty when the shop only knows a phone number. */
  email: z.email().or(z.literal("")),
  /** WhatsApp number with country code, "+919812345678". Without it reminders go by email. */
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/).optional(),
  city: z.string(),
  /** How the owner says the name, e.g. "Sharma ji". Used to resolve spoken commands. */
  aliases: z.array(z.string()).default([]),
  /** PayPal sandbox personal (payer) account that receives the invoice. Falls back to `email`. */
  paypalEmail: z.email().optional(),
  /** INR clients pay through Razorpay, every other currency through PayPal. */
  currency: z.enum(["INR", "USD"]).default("INR"),
});
export type Client = z.infer<typeof ClientSchema>;

const DateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const InvoiceSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  clientEmail: z.email().or(z.literal("")),
  description: z.string(),
  amountInr: z.number().nonnegative(),
  /** Rupees received so far (part payments included). */
  paidInr: z.number().nonnegative().default(0),
  status: InvoiceStatusSchema,
  /** IST calendar dates, "2026-09-26". */
  issuedOn: DateKey,
  dueOn: DateKey,
  paidOn: DateKey.nullable(),
  lastReminderOn: DateKey.nullable(),
  /** Payer link (Razorpay payment link or PayPal sandbox invoice), when known. */
  payUrl: z.string().nullable().optional(),
  provider: z.enum(["razorpay", "paypal"]).default("razorpay"),
  /** The provider's own id: plink_... or INV2-... */
  providerId: z.string().nullable().default(null),
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: "Draft",
  awaiting_approval: "Approval baaki",
  sent: "Sent",
  part_paid: "Aadha mila",
  overdue: "Late",
  paid: "Paid",
  disputed: "Disputed",
  cancelled: "Cancelled",
};

/** Money still expected on this invoice. */
export function isOpen(status: InvoiceStatus): boolean {
  return status === "sent" || status === "part_paid" || status === "overdue";
}

export interface Hisaab {
  toReceive: number;
  toReceiveCount: number;
  overdue: number;
  overdueCount: number;
  receivedToday: number;
  receivedTodayCount: number;
}

/** "Aaj ka hisaab": open receivables, the overdue part of them, and money received today (IST). */
export function summarizeHisaab(invoices: readonly Invoice[], now: Date = new Date()): Hisaab {
  const today = istDateKey(now);
  const out: Hisaab = { toReceive: 0, toReceiveCount: 0, overdue: 0, overdueCount: 0, receivedToday: 0, receivedTodayCount: 0 };
  for (const inv of invoices) {
    const due = inv.amountInr - inv.paidInr;
    if (isOpen(inv.status)) {
      out.toReceive += due;
      out.toReceiveCount++;
    }
    if (inv.status === "overdue") {
      out.overdue += due;
      out.overdueCount++;
    }
    if (inv.status === "paid" && inv.paidOn === today) {
      out.receivedToday += inv.amountInr;
      out.receivedTodayCount++;
    }
  }
  return out;
}
