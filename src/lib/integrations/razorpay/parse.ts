import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PaymentEvent } from "../../store/invoices";
import type { CreateLinkInput, PaymentLink } from "../types";

/** Razorpay JSON -> domain types, request bodies, and webhook verification. Pure. */

const LinkPaymentSchema = z.object({ payment_id: z.string(), amount: z.coerce.number(), method: z.string().nullish(), status: z.string().nullish(), created_at: z.coerce.number().nullish() }).loose();

export const LinkRawSchema = z
  .object({
    id: z.string(),
    reference_id: z.string().nullish(),
    status: z.string(),
    amount: z.coerce.number(),
    amount_paid: z.coerce.number().nullish(),
    currency: z.string().default("INR"),
    short_url: z.string(),
    // Razorpay sends null or [] before the first payment, and an object for a single one in some replies.
    payments: z.union([z.array(LinkPaymentSchema), LinkPaymentSchema.transform((p) => [p])]).nullish().catch(null),
  })
  .loose();
export const LinkListRawSchema = z.object({ payment_links: z.array(LinkRawSchema).default([]) }).loose();
export const RazorpayRefundRawSchema = z.object({ id: z.string(), status: z.string().default("processed"), amount: z.coerce.number(), currency: z.string().default("INR") }).loose();

export function toPaymentLink(raw: z.infer<typeof LinkRawSchema>): PaymentLink {
  return {
    id: raw.id,
    referenceId: raw.reference_id ?? null,
    status: raw.status,
    amountPaise: raw.amount,
    paidPaise: raw.amount_paid ?? 0,
    currency: raw.currency,
    url: raw.short_url,
    paymentIds: (raw.payments ?? []).map((p) => p.payment_id),
    payments: (raw.payments ?? []).map((p) => ({ id: p.payment_id, amountPaise: p.amount, method: p.method ?? null, status: p.status ?? "unknown", paidAt: p.created_at ? new Date(p.created_at * 1000).toISOString() : null })),
  };
}

/**
 * Body for a standard payment link. Checkout offers UPI, cards and netbanking by itself;
 * upi_link is never set (it needs separate activation and may not work in test mode).
 */
export function linkCreateBody(input: CreateLinkInput) {
  return {
    amount: input.amountPaise,
    currency: input.currency,
    accept_partial: input.acceptPartial ?? false,
    // Razorpay refuses a first part payment below Rs 1; ask for at least a tenth.
    ...(input.acceptPartial ? { first_min_partial_amount: Math.max(100, Math.ceil(input.amountPaise / 10)) } : {}),
    reference_id: input.referenceId,
    description: input.description,
    customer: { name: input.clientName, email: input.clientEmail },
    // Bahi sends the link itself, so Razorpay must not also message the client.
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { customer_id: input.clientId, ...(input.approvalStamp ? { bahi_approval: input.approvalStamp } : {}) },
    ...(input.returnUrl ? { callback_url: input.returnUrl, callback_method: "get" } : {}),
  };
}

export function linkRefundBody(input: { amountPaise: number; reason: string; receipt?: string }) {
  return { amount: input.amountPaise, speed: "normal", ...(input.receipt ? { receipt: input.receipt } : {}), notes: { reason: input.reason.slice(0, 250) } };
}

// ---------------------------------------------------------------- webhook

/** HMAC-SHA256 of the raw request bytes. Compare before parsing anything. */
export function validSignature(raw: Uint8Array, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex"));
  const got = Buffer.from(signature);
  return got.length === want.length && timingSafeEqual(got, want);
}

const Entity = <T extends z.ZodType>(entity: T) => z.object({ entity }).loose();
const WebhookSchema = z
  .object({
    event: z.string(),
    created_at: z.number().optional(),
    payload: z
      .object({
        payment_link: Entity(z.object({ id: z.string(), reference_id: z.string().nullish(), currency: z.string().default("INR"), amount_paid: z.coerce.number().nullish() }).loose()).optional(),
        payment: Entity(z.object({ id: z.string(), amount: z.coerce.number().int().positive(), status: z.string(), method: z.string().nullish(), created_at: z.number().optional() }).loose()).optional(),
      })
      .loose(),
  })
  .loose();

/** A verified webhook body as a PaymentEvent. Null for events that are not about a payment link. */
export function parseWebhook(raw: string, eventId: string | null): PaymentEvent | null {
  const w = WebhookSchema.parse(JSON.parse(raw));
  const link = w.payload.payment_link?.entity;
  if (!link || !w.event.startsWith("payment_link.")) return null;
  const pay = w.payload.payment?.entity;
  const seconds = pay?.created_at ?? w.created_at;
  return {
    // The header is always there in practice; the body hash still makes a repeat a repeat.
    eventId: eventId || `sha256_${createHash("sha256").update(raw).digest("hex")}`,
    type: w.event,
    referenceId: link.reference_id ?? null,
    linkId: link.id,
    currency: link.currency,
    linkPaidPaise: link.amount_paid ?? 0,
    payment: pay && pay.status === "captured" ? { id: pay.id, amountPaise: pay.amount, method: pay.method ?? null, paidAt: seconds ? new Date(seconds * 1000) : new Date() } : null,
    payload: w,
  };
}
