import { receiveWhatsapp, whatsappFailed } from "@/lib/collect/whatsapp";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { twilioWebhookUrl } from "@/lib/integrations/twilio/live";
import { parseTwilio, validTwilioSignature } from "@/lib/integrations/twilio/parse";
import { runJobsSoon } from "@/lib/jobs";
import { asTenant, FIRST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";

const MAX_BYTES = 64 * 1024;
/** An empty TwiML answer: Bahi replies through Swytchcode, never inside the webhook. */
const done = () => new Response("<Response/>", { headers: { "content-type": "text/xml" } });

/**
 * POST /api/webhooks/twilio: WhatsApp messages and delivery receipts. The signature covers the
 * public address (BAHI_PUBLIC_URL) and every field, and is checked before anything is read.
 */
export async function POST(request: Request) {
  const token = getEnv().TWILIO_AUTH_TOKEN;
  if (!token) return Response.json({ error: "webhook not configured" }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  const params = new URLSearchParams(raw);
  const url = `${twilioWebhookUrl()}${new URL(request.url).search}`;
  if (!validTwilioSignature(url, params, request.headers.get("x-twilio-signature"), token)) return Response.json({ error: "bad signature" }, { status: 401 });

  const event = parseTwilio(params);
  if (!event) return done();
  const db = await getDb();
  // The number and its token belong to the first shop.
  return asTenant(FIRST_SHOP, async () => {
  if (event.type === "message") {
    if ((await receiveWhatsapp(db, event.message)) === "queued") runJobsSoon();
  } else if (event.status === "failed" || event.status === "undelivered") {
    console.warn(`[whatsapp] ${event.id} ${event.status}, code ${event.errorCode ?? "none"}`);
    if (await whatsappFailed(db, event.id)) runJobsSoon();
  }
  return done();
  }, db);
}
