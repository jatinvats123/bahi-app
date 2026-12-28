import { receiveTelegram } from "@/lib/collect/telegram";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { getIntegrations } from "@/lib/integrations";
import { parseTelegram, validWebhookSecret } from "@/lib/integrations/telegram/parse";
import { runJobsSoon } from "@/lib/jobs";
import { asTenant, FIRST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";

const MAX_BYTES = 64 * 1024;

/** POST /api/webhooks/telegram: messages to the bot. The secret header is checked before anything is read. */
export async function POST(request: Request) {
  const token = getEnv().TELEGRAM_BOT_TOKEN;
  if (!token) return Response.json({ error: "webhook not configured" }, { status: 503 });
  if (!validWebhookSecret(request.headers.get("x-telegram-bot-api-secret-token"), token)) return Response.json({ error: "bad secret" }, { status: 401 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return Response.json({ error: "too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "not JSON" }, { status: 400 });
  }
  const message = parseTelegram(body);
  if (message) {
    const db = await getDb();
    await asTenant(FIRST_SHOP, async () => {
      if ((await receiveTelegram(db, getIntegrations(), message)) === "queued") runJobsSoon();
    }, db);
  }
  // Bahi answers through Swytchcode, never inside the webhook.
  return Response.json({ ok: true });
}
