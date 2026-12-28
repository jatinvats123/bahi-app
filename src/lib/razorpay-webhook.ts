import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { invoices } from "./db/schema";
import { raiseAlert } from "./guardrails/alerts";
import { parseWebhook, validSignature } from "./integrations/razorpay/parse";
import { runJobsSoon } from "./jobs";
import { applyPayment, type PaymentEvent } from "./store/invoices";
import { asTenant, FIRST_SHOP, GUEST_SHOP } from "./tenant";

const MAX_BYTES = 256 * 1024;

/**
 * The only way money becomes "received" without the owner. The signature is checked on the raw
 * bytes, with that shop's own secret, before anything is parsed. A 5xx makes Razorpay retry; a
 * repeat of the same event answers 200 and changes nothing. A forged one is told to the owner of `target`.
 */
export async function razorpayWebhook(request: Request, secret: string | null, shopOf: (e: PaymentEvent) => Promise<string>, target: string): Promise<Response> {
  if (!secret) return Response.json({ error: "webhook not configured" }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  if (!validSignature(raw, request.headers.get("x-razorpay-signature"), secret)) {
    // Nothing is known about the sender, so an outage of our own database must not change the answer.
    await asTenant(target, () => raiseAlert({ what: "Mark a bill as paid with a payment message that Razorpay did not sign", rule: "bahi-webhook-signature", by: "bahi", reason: "The signature does not match this shop's secret, so the message is not from Razorpay.", source: "A message to the payment webhook", input: new TextDecoder().decode(raw.slice(0, 2_000)) })).catch((e: unknown) => console.error("[webhook] alert not written", e));
    return Response.json({ error: "bad signature" }, { status: 401 });
  }

  let event;
  try {
    event = parseWebhook(new TextDecoder().decode(raw), request.headers.get("x-razorpay-event-id"));
  } catch (e) {
    console.error("[webhook] signed body has an unexpected shape", e);
    return Response.json({ error: "unexpected body" }, { status: 400 });
  }
  if (!event) return Response.json({ result: "ignored" });
  const db = await getDb();
  const out = await asTenant(await shopOf(event), () => applyPayment(db, event), db);
  if (out.result === "mismatch" || out.result === "unknown_invoice") console.warn(`[webhook] ${event.type} ${out.result}: link ${event.linkId}, reference ${event.referenceId ?? "none"}`);
  if (out.result === "applied") runJobsSoon();
  return Response.json(out);
}

/** The first shop and the visitor demo share one Razorpay account, so one secret covers both and nobody else. */
export async function firstShopOrGuest(e: PaymentEvent): Promise<string> {
  const db = await getDb();
  const [inv] = e.referenceId ? await db.select({ shop: invoices.workspace }).from(invoices).where(eq(invoices.referenceId, e.referenceId)) : [];
  return inv?.shop === GUEST_SHOP ? GUEST_SHOP : FIRST_SHOP;
}
