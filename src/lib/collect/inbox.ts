import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers, messages } from "../db/schema";
import type { EmailMessage, Integrations } from "../integrations/types";
import type { Workspace } from "../store/invoices";
import { contactOf } from "./books";
import { handleReply } from "./replies";

/** Email replies. Only mail in the thread of a message Bahi sent counts; the rest of the inbox is not touched. */

/** The new part of a reply, without the quoted message under it. */
export function replyOnly(text: string): string {
  const cut = text.search(/^(?:On .{5,200}wrote:|-{2,} ?Original Message|From: .+)$/ms);
  return (cut > 0 ? text.slice(0, cut) : text)
    .split("\n")
    .filter((l) => !l.startsWith(">"))
    .join("\n")
    .trim();
}

const plain = (email: string) => email.toLowerCase().replace(/\+[^@]*(?=@)/, "");

/** Of these mails, the ones that answer Bahi: thread id -> the message it answers. */
export async function answersToBahi(db: Db, mails: readonly { id: string; threadId: string }[]) {
  if (!mails.length) return [];
  const sent = await db.select().from(messages).where(and(eq(messages.direction, "out"), eq(messages.channel, "email"), inArray(messages.threadId, [...new Set(mails.map((m) => m.threadId))])));
  // With a demo address like you+client@gmail.com Bahi's own mail also lands in the inbox.
  const own = new Set(sent.map((s) => s.providerId));
  return mails.flatMap((mail) => {
    const about = sent.filter((s) => s.threadId === mail.threadId).at(-1);
    return about?.customerId && !own.has(mail.id) ? [{ mail, about }] : [];
  });
}

export async function takeEmailReply(db: Db, io: Integrations, about: typeof messages.$inferSelect, m: EmailMessage): Promise<void> {
  const customerId = about.customerId!;
  const [customer] = await db.select().from(customers).where(eq(customers.id, customerId));
  if (!customer) return;
  const text = replyOnly(m.bodyText) || m.snippet;
  const at = new Date(m.receivedAt);
  await db.insert(messages).values({ id: m.id, workspace: about.workspace, direction: "in", channel: "email", customerId, invoiceId: about.invoiceId, peer: m.fromEmail, body: text, threadId: m.threadId, status: "received", at }).onConflictDoNothing();
  await handleReply(db, io, { id: m.id, workspace: about.workspace as Workspace, customerId, invoiceId: about.invoiceId, text, at, doubtful: plain(m.fromEmail) !== plain(contactOf(customer).email) });
  const done = await io.gmail.markProcessed(m.id);
  if (!done.ok) console.warn("[collect] reply handled but not labelled in Gmail:", done.error.message);
}

export async function pollEmailReplies(db: Db, io: Integrations): Promise<number> {
  const list = await io.gmail.listUnread({ max: 50 });
  if (!list.ok) throw new Error(list.error.message);
  const found = await answersToBahi(db, list.value);
  for (const { mail, about } of found) {
    const m = await io.gmail.getMessage(mail.id);
    if (!m.ok) throw new Error(m.error.message);
    await takeEmailReply(db, io, about, m.value);
  }
  return found.length;
}
