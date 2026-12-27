import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { bulkPlans, jobs } from "../db/schema";
import { getEnv } from "../env";
import { formatIST } from "../format";
import { guardrailConfig } from "../guardrails/config";
import { buildPolicies, evaluatePolicies } from "../guardrails/policies";
import { gmailSendBody } from "../integrations/gmail/parse";
import { sendBody as telegramBody } from "../integrations/telegram/parse";
import { messageBody } from "../integrations/twilio/parse";
import type { Integrations } from "../integrations/types";
import { makeReceipt, receiptUrl } from "../receipts";
import { chatOf } from "../store/chats";
import { getSettings } from "../store/settings";
import { TOOLS } from "../swytch/tools";
import { currentShop, tenantId } from "../tenant";
import { contactOf, leftInr, openBills, recordAction } from "./books";
import { approachFor, memories, NO_MEMORY, wordsFor } from "./memory";
import { holdReason, queueReminder } from "./remind";
import { dayKey, NEEDS_OWNER, nextSendTime, nextStage, parseStageDays, type Stage } from "./schedule";
import { canReach } from "./send";
import { messageText } from "./text";

/**
 * "What if?" for a reminder to everyone who is late. Bahi first writes down exactly who gets what, what
 * would be stopped and what needs its own yes. Nothing is queued until the owner confirms, and then only
 * the customers left on the list, with the words that were shown.
 */

const ItemSchema = z.object({
  invoiceId: z.string(),
  client: z.string(),
  amountInr: z.number(),
  /** Still open when the list was made; a change means the message no longer fits. */
  leftPaise: z.number(),
  what: z.enum(["send", "blocked", "approval"]),
  reason: z.string(),
  channel: z.enum(["telegram", "whatsapp", "email"]).nullable(),
  text: z.string().nullable(),
});
export type BulkItem = z.infer<typeof ItemSchema>;
export interface BulkPlan {
  id: string;
  items: BulkItem[];
  sendsAt: string;
  expiresAt: string;
}

const VALID_MS = 30 * 60_000;
const own = (id: string) => and(eq(bulkPlans.id, id), eq(bulkPlans.workspace, tenantId()));

export async function previewBulk(db: Db, io: Integrations, now = new Date()): Promise<BulkPlan> {
  const settings = await getSettings(db);
  const base = parseStageDays(settings.stageDays);
  const today = dayKey(now);
  const on = dayKey(nextSendTime(now));
  const known = await memories(db, today);
  // The same rules Swytchcode will apply, asked in advance. Its own answer at sending time still decides.
  const policies = buildPolicies({ ...(await guardrailConfig(db)), approvalMode: "desk" });
  const items: BulkItem[] = [];
  for (const bill of await openBills(db)) {
    const { inv, customer } = bill;
    if (inv.dueOn >= today) continue;
    const to = contactOf(customer);
    const how = approachFor(known.get(customer.id) ?? NO_MEMORY, base);
    const stage = nextStage(inv, on, how.days);
    const facts = { invoiceId: inv.id, client: customer.name, amountInr: leftInr(inv), leftPaise: inv.amountPaise - inv.paidPaise };
    const stopped = (reason: string) => items.push({ ...facts, what: "blocked", reason, channel: null, text: null });
    const hold = holdReason(bill, "manual");
    if (settings.stopped) stopped("Sab kaam ruka hua hai");
    else if (hold) stopped(hold);
    else if (inv.lastReminderOn === today) stopped("Aaj reminder ja chuka hai");
    else if (stage && NEEDS_OWNER.has(stage)) items.push({ ...facts, what: "approval", reason: stage === "notice" ? "Formal notice ka samay hai, iske liye alag haan chahiye" : "Aakhri reminder ka samay hai, iske liye alag haan chahiye", channel: null, text: null });
    else {
      const reach = await canReach(db, io, to, undefined, now);
      // A joined chat wins over the place of the last answer, as in deliver().
      const channel = reach === "whatsapp" && known.get(customer.id)?.channel === "email" && to.email ? "email" : reach;
      if (!channel) {
        stopped("Na chat hai na email");
        continue;
      }
      const text = messageText(wordsFor<Stage>("polite", how.tone) as "polite" | "firm", customer.language, { name: to.name, business: currentShop().name, amountInr: facts.amountInr, work: inv.description, invoiceId: inv.id, dueOn: inv.dueOn, payUrl: inv.payUrl });
      const call = channel === "email" ? { tool: TOOLS.gmailSend.id, input: { params: { userId: "me" }, body: gmailSendBody({ to: to.email, subject: inv.id, text }) } } : channel === "telegram" ? { tool: TOOLS.telegramSend.id, input: { body: telegramBody({ chatId: (await chatOf(db, customer.id))!, text }) } } : { tool: TOOLS.whatsappSend.id, input: { body: messageBody({ to: to.phone!, text }, getEnv().TWILIO_WHATSAPP_FROM ?? "+14155238886") } };
      const verdict = evaluatePolicies(policies, call.tool, { ...call.input, tenant: tenantId() });
      if (verdict.decision !== "allowed") stopped("Aapke niyam is pate ya number par bhejne nahi dete");
      else items.push({ ...facts, what: "send", reason: how.why ?? "Aapka aam reminder", channel, text });
    }
  }
  const id = `bulk_${randomBytes(8).toString("hex")}`;
  const expiresAt = new Date(now.getTime() + VALID_MS);
  // One open list at a time, so there is never a question which one a yes was for.
  await db.update(bulkPlans).set({ status: "dropped" }).where(and(eq(bulkPlans.workspace, tenantId()), eq(bulkPlans.status, "preview")));
  await db.insert(bulkPlans).values({ id, workspace: tenantId(), items, createdAt: now, expiresAt });
  return { id, items, sendsAt: formatIST(nextSendTime(now)), expiresAt: expiresAt.toISOString() };
}

/** The list waiting for the owner, if any. */
export async function openBulk(db: Db, now = new Date()): Promise<BulkPlan | null> {
  const [row] = await db.select().from(bulkPlans).where(and(eq(bulkPlans.workspace, tenantId()), eq(bulkPlans.status, "preview"), gt(bulkPlans.expiresAt, now))).orderBy(desc(bulkPlans.createdAt)).limit(1);
  const items = row ? z.array(ItemSchema).safeParse(row.items).data : undefined;
  return row && items?.length ? { id: row.id, items, sendsAt: formatIST(nextSendTime(now)), expiresAt: row.expiresAt.toISOString() } : null;
}

export async function dropBulk(db: Db, id: string): Promise<void> {
  await db.update(bulkPlans).set({ status: "dropped" }).where(and(own(id), eq(bulkPlans.status, "preview")));
}

/** Queue exactly these customers. A name that was not sendable on the list refuses the whole thing. */
export async function confirmBulk(db: Db, io: Integrations, id: string, include: readonly string[], now = new Date()): Promise<{ ok: boolean; message: string }> {
  const [row] = await db.select().from(bulkPlans).where(own(id));
  const items = row ? (z.array(ItemSchema).safeParse(row.items).data ?? []) : [];
  const chosen = items.filter((i) => i.what === "send" && include.includes(i.invoiceId));
  if (!row) return { ok: false, message: "Ye list nahi mili." };
  if (!chosen.length) return { ok: false, message: "Kam se kam ek customer chunein." };
  if (chosen.length !== new Set(include).size) return { ok: false, message: "Is list mein kuch naam bheje nahi ja sakte. List dobara banayein." };
  const [mine] = await db.update(bulkPlans).set({ status: "confirmed", confirmed: chosen.map((i) => i.invoiceId) }).where(and(own(id), eq(bulkPlans.status, "preview"), gt(bulkPlans.expiresAt, now))).returning({ id: bulkPlans.id });
  if (!mine) return { ok: false, message: "Ye list purani ho gayi hai. Dobara banayein." };
  // The list has the last word for the day: automatic reminders already waiting for these bills step back, also
  // for the names the owner took off. Their keys stay used, so they are not planned again for the same day.
  const listed = items.filter((i) => i.what === "send").map((i) => i.invoiceId);
  await db.update(jobs).set({ status: "done", lastError: null }).where(and(eq(jobs.workspace, tenantId()), eq(jobs.kind, "reminder.send"), eq(jobs.status, "queued"), inArray(sql`${jobs.payload}->>'invoiceId'`, listed), sql`${jobs.payload}->>'approved' is null`));
  let queued = 0;
  for (const i of chosen) if ((await queueReminder(db, { invoiceId: i.invoiceId, kind: "manual", text: i.text!, leftPaise: i.leftPaise, fromList: id }, now)).queued) queued++;
  const receipt = await makeReceipt(db, {
    kind: "bulk", title: "Reminder list confirmed", outcome: "done", mode: io.mode, at: now.toISOString(), shop: currentShop().name, summary: `The owner confirmed ${chosen.length} of ${items.length} customers. Only these were queued.`, rule: null, exitCode: null, reached: null,
    steps: [{ text: `${items.length} on the list`, ok: true }, { text: `${items.filter((i) => i.what === "blocked").length} held back, ${items.filter((i) => i.what === "approval").length} need their own yes`, ok: true }, { text: `${items.filter((i) => i.what === "send").length - chosen.length} removed by the owner`, ok: true }, { text: `${queued} queued`, ok: queued === chosen.length }],
    facts: [{ label: "Bills", value: chosen.map((i) => i.invoiceId).join(", ") }],
  }, `bulk:${id}`);
  await recordAction(db, {}, { what: `List confirm: ${chosen.map((i) => i.client).join(", ")}`, trigger: "Aapne list dekhkar haan kaha", rule: "Sirf confirm kiye hue naam", result: `${queued} reminder line mein. Raseed: ${receiptUrl(receipt)}` });
  return { ok: true, message: nextSendTime(now) <= now ? "Bhej rahe hain." : "Subah 9 baje jayega (Som se Shani, 9 se 7)." };
}
