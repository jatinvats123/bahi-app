import "server-only";
import { getEnv } from "../../env";
import { asTenant, FIRST_SHOP, tenantId } from "../../tenant";
import { liveCall } from "../live-call";
import { failure, success } from "../result";
import type { TelegramAdapter } from "../types";
import { BotSchema, DoneSchema, FileSchema, messageRef, SentSchema, sendBody } from "./parse";
import { startRelay } from "./relay";

/** The bot belongs to the first shop, like the WhatsApp number. */
export function telegramMissing(): string[] {
  if (tenantId() !== FIRST_SHOP) return ["a Telegram bot of this shop"];
  return getEnv().TELEGRAM_BOT_TOKEN ? [] : ["TELEGRAM_BOT_TOKEN"];
}

/** Telegram through Swytchcode. The token is with `swy auth connect telegram`, never in a request here. */
export function createTelegramLive(): TelegramAdapter {
  const off = () => failure<never>({ kind: "not_found", message: `Telegram is not set up: ${telegramMissing().join(", ")}` });
  return {
    async send(input, ctx) {
      if (telegramMissing().length) return off();
      const r = await liveCall("telegramSend", { body: sendBody(input) }, SentSchema, { ctx, summary: `chat ${input.chatId.replace(/\d(?=\d{4})/g, "x")}`, what: "Telegram message" });
      return r.ok ? success({ id: messageRef(r.value.result.chat.id, r.value.result.message_id) }, r.ms) : r;
    },
    async bot(ctx) {
      if (telegramMissing().length) return off();
      const r = await liveCall("telegramGetBot", {}, BotSchema, { ctx, what: "Telegram bot" });
      return r.ok ? success({ username: r.value.result.username }, r.ms) : r;
    },
  };
}

const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

/**
 * The bytes of a photo or voice note. Swytchcode looks the file up; the download itself cannot go
 * through it, because its replies are JSON and capped at 100 KB.
 */
export async function fetchTelegramFile(fileId: string): Promise<Uint8Array> {
  const f = await liveCall("telegramGetFile", { params: { file_id: fileId } }, FileSchema, { what: "Telegram file" });
  if (!f.ok) throw new Error(f.error.message);
  if ((f.value.result.file_size ?? 0) > MAX_MEDIA_BYTES) throw new Error("media is too large");
  const res = await fetch(`https://api.telegram.org/file/bot${getEnv().TELEGRAM_BOT_TOKEN}/${f.value.result.file_path}`, { signal: AbortSignal.timeout(20_000), redirect: "error" }).catch(() => null);
  if (!res?.ok) throw new Error(`Telegram file answered ${res?.status ?? "nothing"}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_MEDIA_BYTES) throw new Error("media is too large");
  return bytes;
}

const TRIES = 5;

/** At start: open the relay and tell Telegram where to deliver messages. */
export function startTelegram(): void {
  const env = getEnv();
  if (env.SWYTCH_MODE !== "live" || !env.TELEGRAM_BOT_TOKEN) return;
  startRelay();
  const url = `${env.BAHI_PUBLIC_URL.replace(/\/$/, "")}/api/webhooks/telegram`;
  if (!url.startsWith("https://")) return console.warn("[telegram] BAHI_PUBLIC_URL is not https, so messages can go out but not come in");
  const connect = async (left: number): Promise<void> => {
    const r = await asTenant(FIRST_SHOP, () => liveCall("telegramSetWebhook", { body: { url, allowed_updates: ["message"], max_connections: 10 } }, DoneSchema, { what: "Telegram webhook" }));
    if (r.ok) return console.log("[telegram] messages arrive at", url);
    console.warn("[telegram] webhook not set:", r.error.message);
    if (left > 1) setTimeout(() => void connect(left - 1).catch(() => undefined), 60_000);
  };
  void connect(TRIES).catch((e: unknown) => console.error("[telegram] start failed", e));
}
