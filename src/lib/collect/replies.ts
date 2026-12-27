import "server-only";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers, messages, replies, type ReplyRow } from "../db/schema";
import { formatDateIST, formatINR } from "../format";
import type { Integrations } from "../integrations/types";
import { setDisputed, updateInvoice } from "../store/invoices";
import { tenantId } from "../tenant";
import { askOwner, billLine, closeDecisions, getBill, openBills, recordAction, type Bill } from "./books";
import { classifyReply, CONFIDENT, type ReplyClass, type ReplyClassifier, type ReplyLabel } from "./classify";
import { paidAtProvider, type PlanPart } from "./remind";
import { addDays, dayKey } from "./schedule";
import { tellOwner } from "./send";
import { detectLanguage } from "./text";

/** A customer answered: understand it, then do only what that label allows. */

export interface IncomingReply {
  id: string;
  customerId: string;
  /** Known when the reply is in the thread of a message Bahi sent. */
  invoiceId?: string | null;
  text: string;
  at: Date;
  /** Came from an address or in a form Bahi cannot tie to this customer: never act on it alone. */
  doubtful?: boolean;
}

export const LABEL_NAME: Record<ReplyLabel, string> = { paid_claim: "Kehte hain paisa bhej diya", promise: "Payment ka wada", dispute: "Bill par vivaad", needs_time: "Samay chahiye", angry: "Naraz", other: "Kuch aur" };

const ownReply = (id: string) => and(eq(replies.id, id), eq(replies.workspace, tenantId()));
const ownCustomer = (id: string) => and(eq(customers.id, id), eq(customers.workspace, tenantId()));
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);
const quote = (t: string) => {
  const one = t.replace(/\s+/g, " ").trim();
  return one.length > 160 ? `${one.slice(0, 157)}...` : one;
};

/** The bill a reply is about: the thread's, else the one Bahi last wrote about, else the oldest open one. */
async function billFor(db: Db, r: IncomingReply): Promise<Bill | null> {
  if (r.invoiceId) return getBill(db, r.invoiceId);
  const open = await openBills(db, r.customerId);
  if (open.length < 2) return open[0] ?? null;
  const [last] = await db.select().from(messages).where(and(eq(messages.workspace, tenantId()), eq(messages.customerId, r.customerId), eq(messages.direction, "out"), eq(messages.status, "sent"), isNotNull(messages.invoiceId))).orderBy(desc(messages.at)).limit(1);
  return open.find((b) => b.inv.id === last?.invoiceId) ?? open[0]!;
}

export async function handleReply(db: Db, io: Integrations, r: IncomingReply, classifier?: ReplyClassifier): Promise<ReplyClass | null> {
  const [seen] = await db.select().from(replies).where(ownReply(r.id));
  if (seen?.handled) return null;
  const language = detectLanguage(r.text);
  if (language) await db.update(customers).set({ language }).where(ownCustomer(r.customerId));

  const bill = await billFor(db, r);
  const read = await classifyReply(r.text, { sentAt: r.at, classifier });
  if (r.doubtful) read.confidence = 0;
  const [made] = await db
    .insert(replies)
    .values({ id: r.id, workspace: tenantId(), customerId: r.customerId, invoiceId: bill?.inv.id ?? null, text: r.text, receivedAt: r.at, model: read.model, label: read.label, promisedDate: read.promisedDate ?? null, amountPaise: read.amountPaise ?? null, confidence: read.confidence })
    .onConflictDoNothing()
    .returning();
  const row = made ?? seen;
  if (!row) return null;
  const done = () => db.update(replies).set({ handled: true }).where(ownReply(r.id));
  if (read.confidence >= CONFIDENT) {
    await applyLabel(db, io, row, read);
    await done();
    return read;
  }
  if (bill) await updateInvoice(db, bill.inv.id, { pauseReason: "unclear" });
  const who = bill ? billLine(bill) : (await nameOf(db, r.customerId));
  await askOwner(db, { kind: "unclear_reply", key: `reply:${r.id}`, customerId: r.customerId, invoiceId: bill?.inv.id, replyId: r.id, title: `Jawab saaf nahi: ${who}`, detail: `"${quote(r.text)}"`, payload: { guess: read.label } });
  await recordAction(db, { customerId: r.customerId, invoiceId: row.invoiceId }, { what: `Jawab samajh nahi aaya: ${who}`, trigger: `"${quote(r.text)}"`, rule: read.label === "promise" ? "Tareekh saaf na ho to aapse poocho" : `Bharosa ${Math.round(read.confidence * 100)}%, 75% se kam par aapse poocho`, result: "Aapse poocha, tab tak reminder ruke hain" });
  await done();
  return read;
}

async function nameOf(db: Db, customerId: string): Promise<string> {
  return (await db.select({ name: customers.name }).from(customers).where(ownCustomer(customerId)))[0]?.name ?? customerId;
}

/** Two parts up to 20,000 rupees, three above, 15 days apart, first one in 3 days. */
export function suggestPlan(leftPaise: number, today: string): PlanPart[] {
  const n = leftPaise > 20_000_00 ? 3 : 2;
  const each = Math.floor(leftPaise / n / 10_000) * 10_000 || Math.floor(leftPaise / n);
  return Array.from({ length: n }, (_, i) => ({ dueOn: addDays(today, 3 + 15 * i), amountPaise: i < n - 1 ? each : leftPaise - each * (n - 1) }));
}

/** What each label is allowed to do. Called for a confident reading and for the owner's correction. */
export async function applyLabel(db: Db, io: Integrations, reply: ReplyRow, c: ReplyClass, byOwner = false): Promise<void> {
  const bill = reply.invoiceId ? await getBill(db, reply.invoiceId) : null;
  const ref = { customerId: reply.customerId, invoiceId: reply.invoiceId };
  const name = bill?.customer.name ?? (await nameOf(db, reply.customerId));
  const who = bill ? billLine(bill) : name;
  const open = bill && (bill.inv.status === "sent" || bill.inv.status === "part_paid");
  const trigger = `${byOwner ? "Aapne bataya" : "Jawab"}: "${quote(reply.text)}"`;
  const why = (what: string, rule: string, result: string) => recordAction(db, ref, { what, trigger, rule, result });

  // Asking to be left alone or disputing goes for the whole customer, even with no open bill.
  if (c.label === "angry" || c.label === "dispute") {
    await db.update(customers).set({ pauseReason: c.label }).where(ownCustomer(reply.customerId));
    if (c.label === "dispute" && open) await setDisputed(db, bill.inv.id, true);
    await askOwner(db, {
      ...ref,
      kind: c.label,
      key: `${c.label}:${reply.id}`,
      replyId: reply.id,
      title: c.label === "dispute" ? `Vivaad: ${who}` : `Naraz customer: ${who}`,
      detail: `"${quote(reply.text)}"`,
    });
    await why(c.label === "dispute" ? `Vivaad, sab roka: ${who}` : `Automatic messages band: ${name}`, c.label === "dispute" ? "Vivaad mein sab reminder band" : "Naraz customer ko automatic message nahi", "Reminder band, aapko bataya");
    await tellOwner(db, io, c.label === "dispute" ? `Vivaad: ${who}. Customer kehte hain: "${quote(reply.text)}". Saare reminder rok diye.` : `${name} naraz lag rahe hain: "${quote(reply.text)}". Automatic messages band hain, aap khud baat karein.`);
    return;
  }
  if (!open) return why(`${LABEL_NAME[c.label]}: ${who}`, "Koi khula bill nahi", "Kuch karne ki zaroorat nahi");

  const id = bill.inv.id;
  switch (c.label) {
    case "paid_claim": {
      // Check, then ask. A message never marks a bill paid.
      const shown = await paidAtProvider(io, bill.inv).then((p) => (p ? "Razorpay/PayPal mein paid dikh raha hai." : "Payment link par abhi paisa nahi dikh raha."), () => "Payment link abhi check nahi ho paya.");
      await updateInvoice(db, id, { pauseReason: "paid_claim" });
      const part = c.amountPaise && c.amountPaise < bill.inv.amountPaise - bill.inv.paidPaise ? c.amountPaise : null;
      await askOwner(db, { ...ref, kind: "confirm_payment", key: `paid:${reply.id}`, replyId: reply.id, title: `Paisa mila? ${who}`, detail: `"${quote(reply.text)}" ${shown}`, payload: part ? { amountPaise: part } : {} });
      return why(`Payment ka daava: ${who}`, "Message se bill paid nahi hota, aapse poocha jaata hai", `${shown} Reminder ruke hain`);
    }
    case "promise": {
      if (!c.promisedDate) return;
      await updateInvoice(db, id, { pauseReason: "promise", promisedOn: c.promisedDate, plan: null });
      return why(`Wada ${day(c.promisedDate)}: ${who}`, "Wade tak reminder band, agle din follow-up", `${day(addDays(c.promisedDate, 1))} ko dobara dekhenge`);
    }
    case "needs_time": {
      const parts = suggestPlan(bill.inv.amountPaise - bill.inv.paidPaise, dayKey(new Date()));
      await updateInvoice(db, id, { pauseReason: "needs_time" });
      await askOwner(db, { ...ref, kind: "part_plan", key: `plan:${reply.id}`, replyId: reply.id, title: `Hisson mein lein? ${who}`, detail: `"${quote(reply.text)}" Sujhav: ${parts.map((p) => `${formatINR(p.amountPaise / 100)} ${day(p.dueOn)}`).join(", ")}.`, payload: { parts } });
      return why(`Samay maanga: ${who}`, "Plan aapki haan ke bina nahi jaata", `${parts.length} hisson ka plan aapke saamne`);
    }
    default:
      return why(`Jawab aaya: ${who}`, "Paise ki koi baat nahi", "Reminder pehle jaise chalenge");
  }
}

/** The owner says what a reply really meant. Kept as labelled data; undoes what the first reading did. */
export async function correctReply(db: Db, io: Integrations, replyId: string, label: ReplyLabel, date: string | null): Promise<boolean> {
  const [row] = await db.update(replies).set({ correctedLabel: label, correctedDate: date, correctedAt: new Date() }).where(ownReply(replyId)).returning();
  if (!row) return false;
  await closeDecisions(db, { replyId }, `label: ${label}`);
  if (row.label === "dispute" || row.label === "angry") await clearCustomerPause(db, row.customerId, row.invoiceId);
  const bill = row.invoiceId ? await getBill(db, row.invoiceId) : null;
  if (bill) await updateInvoice(db, bill.inv.id, { pauseReason: null, promisedOn: null });
  await applyLabel(db, io, row, { label, confidence: 1, ...(date ? { promisedDate: date } : {}), ...(row.amountPaise ? { amountPaise: row.amountPaise } : {}) }, true);
  return true;
}

export async function clearCustomerPause(db: Db, customerId: string, invoiceId: string | null): Promise<void> {
  await db.update(customers).set({ pauseReason: null }).where(ownCustomer(customerId));
  if (invoiceId) await setDisputed(db, invoiceId, false);
}
