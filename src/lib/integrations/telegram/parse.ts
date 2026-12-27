import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Telegram Bot API <-> domain. Pure. https://core.telegram.org/bots/api */

export const TOKEN_RE = /^\d{5,15}:[\w-]{30,60}$/;

/** Every good answer is { ok: true, result }. */
const answer = <S extends z.ZodType>(result: S) => z.object({ ok: z.literal(true), result });
export const SentSchema = answer(z.object({ message_id: z.number(), chat: z.object({ id: z.number() }) }));
export const BotSchema = answer(z.object({ username: z.string() }));
export const FileSchema = answer(z.object({ file_path: z.string().regex(/^[\w./-]+$/), file_size: z.number().optional() }));
export const DoneSchema = answer(z.literal(true));

export interface OutgoingTelegram {
  chatId: string;
  text: string;
  /** A link under the message. Telegram only takes public https addresses. */
  button?: { text: string; url: string };
}

export function sendBody(m: OutgoingTelegram): Record<string, unknown> {
  return {
    chat_id: m.chatId,
    // Plain text: no formatting mode, so nothing a customer wrote can change how a message looks.
    text: m.text.slice(0, 4000),
    link_preview_options: { is_disabled: true },
    ...(m.button?.url.startsWith("https://") ? { reply_markup: { inline_keyboard: [[m.button]] } } : {}),
  };
}

/** Telegram repeats this with every message, so only Telegram can call the webhook. Made from the token: nothing more to keep. */
export function webhookSecret(token: string): string {
  return createHmac("sha256", token).update("bahi telegram webhook").digest("hex");
}

export function validWebhookSecret(given: string | null, token: string): boolean {
  const a = Buffer.from(webhookSecret(token));
  const b = Buffer.from(given ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A message id is only unique inside its chat. */
export const messageRef = (chatId: number | string, messageId: number) => `${chatId}:${messageId}`;

const Update = z.object({
  message: z.object({
    message_id: z.number(),
    from: z.object({ is_bot: z.boolean(), first_name: z.string().default("") }),
    chat: z.object({ id: z.number(), type: z.string() }),
    text: z.string().optional(),
    caption: z.string().optional(),
    reply_to_message: z.object({ message_id: z.number() }).optional(),
    photo: z.array(z.object({ file_id: z.string(), file_size: z.number().optional() })).optional(),
    voice: z.object({ file_id: z.string(), mime_type: z.string().optional() }).optional(),
    audio: z.object({ file_id: z.string(), mime_type: z.string().optional() }).optional(),
  }),
});

export interface IncomingTelegram {
  id: string;
  chatId: string;
  /** The name the person chose on Telegram. Shown to the owner, never trusted. */
  name: string;
  text: string;
  repliedTo: string | null;
  /** `url` holds Telegram's file id. */
  media: { url: string; type: string }[];
  /** The person pressed Start: the code from their link, or "" without one. */
  start: string | null;
}

/** A verified webhook -> the message. Null for groups, bots and everything Bahi does not use. */
export function parseTelegram(raw: unknown): IncomingTelegram | null {
  const m = Update.safeParse(raw).data?.message;
  if (!m || m.chat.type !== "private" || m.from.is_bot) return null;
  const text = (m.text ?? m.caption ?? "").slice(0, 2000);
  const sound = m.voice ?? m.audio;
  // Telegram lists a photo in several sizes, the largest last.
  const photo = m.photo?.at(-1);
  return {
    id: `tg:${messageRef(m.chat.id, m.message_id)}`,
    chatId: String(m.chat.id),
    name: m.from.first_name.slice(0, 60),
    text,
    repliedTo: m.reply_to_message ? messageRef(m.chat.id, m.reply_to_message.message_id) : null,
    media: photo ? [{ url: photo.file_id, type: "image/jpeg" }] : sound ? [{ url: sound.file_id, type: sound.mime_type ?? "audio/ogg" }] : [],
    start: /^\/start(?:\s+(\S*))?\s*$/.exec(text) ? (/^\/start\s+(\S+)/.exec(text)?.[1] ?? "") : null,
  };
}
