import "server-only";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "../db/client";
import { messages } from "../db/schema";
import { getEnv } from "../env";
import { STOP_ID } from "../guardrails/stop";
import type { CallCtx, Integrations } from "../integrations/types";
import { whatsappMissing } from "../integrations/twilio/live";
import type { ExecError } from "../swytch/errors";
import { chatOf, removeChat } from "../store/chats";
import { isConnected } from "../store/connections";
import { FIRST_SHOP, tenantId } from "../tenant";

/**
 * One message to one customer, at most once per key. Telegram when the customer joined a chat, then
 * WhatsApp (free text inside its 24-hour window, an approved template outside it), email otherwise.
 */

const WINDOW_MS = 24 * 3_600_000;

/** The other side wrote to us on WhatsApp in the last 24 hours. */
export async function whatsappWindowOpen(db: Db, phone: string, now = new Date()): Promise<boolean> {
  const [m] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.workspace, tenantId()), eq(messages.peer, phone), eq(messages.direction, "in"), eq(messages.channel, "whatsapp"), gt(messages.at, new Date(now.getTime() - WINDOW_MS))))
    .limit(1);
  return Boolean(m);
}

export class SendError extends Error {
  constructor(readonly error: ExecError) {
    super(error.message);
  }
}
/** The emergency stop caught the call. The job goes back in the queue instead of failing. */
export class StoppedError extends SendError {}

export type Channel = "telegram" | "whatsapp" | "email";

export interface Outgoing {
  key: string;
  customerId: string;
  invoiceId: string;
  kind: string;
  phone: string | null;
  email: string;
  subject: string;
  text: string;
  /** Longer email body (formal notice). WhatsApp always gets `text`. */
  emailText?: string;
  /** Values for the approved template, or null when this message has no template. */
  template: Record<string, string> | null;
  /** The approved template for this kind of message. Left out = the reminder template, null = there is none. */
  templateSid?: string | null;
  /** The customer answers by email, so write there first. */
  prefer?: Channel;
  /** A document, or a message that already failed in the chat. */
  emailOnly?: boolean;
  /** A link shown as a button, where the chat has buttons. The text holds the same link. */
  button?: { text: string; url: string };
}

/** The provider may have sent it although we have no answer. Sending again could message someone twice. */
function maybeSent(e: ExecError): boolean {
  return e.kind === "timeout" || e.kind === "network" || (e.httpStatus ?? 0) >= 500;
}

const whatsappReady = (io: Integrations) => io.mode === "mock" || whatsappMissing().length === 0;
const templateFor = (m: Pick<Outgoing, "templateSid">) => (m.templateSid === undefined ? getEnv().TWILIO_REMINDER_TEMPLATE_SID : (m.templateSid ?? undefined));

/** Can a message reach this customer at all right now? */
export async function canReach(db: Db, io: Integrations, to: { customerId: string; phone: string | null; email: string }, templateSid?: string | null, now = new Date()): Promise<Channel | null> {
  if (await chatOf(db, to.customerId)) return "telegram";
  if (to.phone && whatsappReady(io) && (templateFor({ templateSid }) || (await whatsappWindowOpen(db, to.phone, now)))) return "whatsapp";
  return to.email && (await isConnected("gmail", db)) ? "email" : null;
}

export async function deliver(db: Db, io: Integrations, m: Outgoing, now = new Date(), ctx?: CallCtx): Promise<{ channel: Channel; how: string }> {
  const id = `out:${m.key}`;
  const own = and(eq(messages.id, id), eq(messages.workspace, tenantId()));
  const base = { workspace: tenantId(), direction: "out" as const, customerId: m.customerId, invoiceId: m.invoiceId, kind: m.kind, body: m.text };
  const fresh = await db.insert(messages).values({ id, ...base, channel: "email", peer: m.email, status: "sending", at: now }).onConflictDoNothing().returning({ id: messages.id });
  if (!fresh.length) {
    const [old] = await db.select().from(messages).where(own);
    if (old?.status === "sent") return { channel: old.channel, how: "already sent" };
    if (old?.status === "sending") throw new Error("Pata nahi pichhli baar message gaya ya nahi, isliye dobara nahi bheja.");
    await db.update(messages).set({ status: "sending" }).where(own);
  }
  const save = (patch: Partial<typeof messages.$inferInsert>) => db.update(messages).set(patch).where(own);
  const failed = async (e: ExecError): Promise<never> => {
    if (!maybeSent(e)) await save({ status: "failed" });
    if (e.policyId === STOP_ID) throw new StoppedError(e);
    throw new SendError(e);
  };

  let note = "";
  // Joining the chat was the customer's own choice, so it comes before where they last answered.
  const chatId = m.emailOnly ? null : await chatOf(db, m.customerId);
  if (chatId) {
    const r = await io.telegram.send({ chatId, text: m.text, button: m.button }, ctx);
    if (r.ok) {
      await save({ status: "sent", channel: "telegram", peer: chatId, providerId: r.value.id });
      return { channel: "telegram", how: "Telegram" };
    }
    if (r.error.policyId === STOP_ID || maybeSent(r.error)) return failed(r.error);
    // 403: the customer blocked the bot. The chat is gone until they open a new link.
    if (r.error.httpStatus === 403) await removeChat(db, m.customerId);
    note = "Telegram ne mana kiya, isliye email";
  }
  if (m.prefer === "email" && m.email) note ||= "email, jahan se customer jawab dete hain";
  else if (!m.emailOnly && m.phone && whatsappReady(io)) {
    const sid = templateFor(m);
    const open = await whatsappWindowOpen(db, m.phone, now);
    const content = open ? { text: m.text } : sid && m.template ? { template: { sid, variables: m.template } } : null;
    if (content) {
      const r = await io.whatsapp.send({ to: m.phone, ...content }, ctx);
      if (r.ok) {
        await save({ status: "sent", channel: "whatsapp", peer: m.phone, providerId: r.value.id });
        return { channel: "whatsapp", how: open ? "WhatsApp" : "WhatsApp template" };
      }
      if (r.error.policyId === STOP_ID || maybeSent(r.error)) return failed(r.error);
      note = "WhatsApp ne mana kiya, isliye email";
    } else {
      note = "WhatsApp ki 24 ghante ki khidki band thi, isliye email";
    }
  }

  if (!m.email) return failed({ kind: "validation", message: "Is client ka email nahi hai. Client list mein jodein." });
  const r = await io.gmail.sendEmail({ to: m.email, subject: m.subject, text: m.emailText ?? m.text }, ctx);
  if (!r.ok) return failed(r.error);
  await save({ status: "sent", channel: "email", peer: m.email, providerId: r.value.id, threadId: r.value.threadId });
  return { channel: "email", how: note || "email" };
}

/** Write to the owner in their own chat: Telegram when joined, else WhatsApp inside its 24-hour window. Null = no chat to write to. */
export async function chatWithOwner(db: Db, io: Integrations, text: string, now = new Date()): Promise<{ channel: Channel; error: ExecError | null } | null> {
  const chatId = await chatOf(db, null);
  if (chatId) {
    const r = await io.telegram.send({ chatId, text });
    return { channel: "telegram", error: r.ok ? null : r.error };
  }
  const to = tenantId() === FIRST_SHOP ? getEnv().OWNER_WHATSAPP : undefined;
  if (!to || !(await whatsappWindowOpen(db, to, now))) return null;
  const r = await io.whatsapp.send({ to, text });
  return { channel: "whatsapp", error: r.ok ? null : r.error };
}

/** Tell the owner now: Slack when connected, and their own chat. Never throws. */
export async function tellOwner(db: Db, io: Integrations, text: string): Promise<void> {
  // Without Slack the owner still sees it as a decision on the home screen.
  const slack = (await isConnected("slack", db)) ? await io.slack.postAlert(text) : null;
  if (slack && !slack.ok) console.warn("[collect] owner alert did not reach Slack:", slack.error.message);
  const chat = await chatWithOwner(db, io, text);
  if (chat?.error) console.warn(`[collect] owner alert did not reach ${chat.channel}:`, chat.error.message);
}
