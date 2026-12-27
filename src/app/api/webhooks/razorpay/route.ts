import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { parseWebhook, validSignature } from "@/lib/integrations/razorpay/parse";
import { runJobsSoon } from "@/lib/jobs";
import { applyPayment } from "@/lib/store/invoices";

export const runtime = "nodejs";

const MAX_BYTES = 256 * 1024;

/**
 * POST /api/webhooks/razorpay: the only way money becomes "received" without the owner.
 * The signature is checked on the raw bytes before anything is parsed. A 5xx makes Razorpay
 * retry; a repeat of the same event answers 200 and changes nothing.
 */
export async function POST(request: Request) {
  const secret = getEnv().RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "webhook not configured" }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  if (!validSignature(raw, request.headers.get("x-razorpay-signature"), secret)) return Response.json({ error: "bad signature" }, { status: 401 });

  let event;
  try {
    event = parseWebhook(new TextDecoder().decode(raw), request.headers.get("x-razorpay-event-id"));
  } catch (e) {
    console.error("[webhook] signed body has an unexpected shape", e);
    return Response.json({ error: "unexpected body" }, { status: 400 });
  }
  if (!event) return Response.json({ result: "ignored" });

  const out = await applyPayment(await getDb(), event);
  if (out.result === "mismatch" || out.result === "unknown_invoice") console.warn(`[webhook] ${event.type} ${out.result}: link ${event.linkId}, reference ${event.referenceId ?? "none"}`);
  if (out.result === "applied") runJobsSoon();
  return Response.json(out);
}
