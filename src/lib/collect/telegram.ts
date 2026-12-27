import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers } from "../db/schema";
import { syncPolicies } from "../guardrails/sync";
import type { IncomingTelegram } from "../integrations/telegram/parse";
import type { Integrations } from "../integrations/types";
import { chatById, redeemChatLink } from "../store/chats";
import { currentShop } from "../tenant";
import { recordAction } from "./books";
import { WELCOME } from "./text";
import { receiveWhatsapp } from "./whatsapp";

/** A Telegram message: Start with a one-time link joins the chat to a person, everything after that works like WhatsApp. */
export async function receiveTelegram(db: Db, io: Integrations, m: IncomingTelegram): Promise<"queued" | "done" | "duplicate" | "unknown"> {
  const joined = m.start ? await redeemChatLink(db, m.start, m) : null;
  const chat = joined ?? (await chatById(db, m.chatId));
  // Anyone can find a bot. Strangers get no answer and nothing is kept.
  if (!chat) return "unknown";
  if (m.start === null) return receiveWhatsapp(db, { id: m.id, from: m.chatId, text: m.text.replace(/^\/(?=stop\b)/i, ""), repliedTo: m.repliedTo, media: m.media }, { channel: "telegram", customerId: chat.customerId });

  // The rule that stops messages to strangers must know this chat before the first message goes out.
  if (joined) await syncPolicies(db);
  const [customer] = chat.customerId ? await db.select().from(customers).where(eq(customers.id, chat.customerId)) : [];
  const text = customer
    ? WELCOME[customer.language](customer.contact || customer.name, currentShop().name)
    : `This chat now belongs to the owner of ${currentShop().name}. Tell me what to do, for example "Send Sharma Traders a bill for 15,000", or send a photo of a bill or a voice note. Bills above your limit come here with a link to approve. Write "stop" to stop everything.`;
  const r = await io.telegram.send({ chatId: m.chatId, text });
  if (!r.ok) console.warn("[telegram] welcome did not go out:", r.error.message);
  if (joined) await recordAction(db, { customerId: chat.customerId }, { what: `Telegram juda: ${customer?.name ?? "aap"}`, trigger: "Ek baar wala link khola", rule: "Sirf aapke banaye link se", result: `Naam: ${chat.name || "khaali"}` });
  return "done";
}
