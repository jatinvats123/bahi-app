import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { decisions, jobs, type InvoiceRow } from "../db/schema";
import { formatDateIST, formatINR } from "../format";
import type { Integrations } from "../integrations/types";
import { isPaypalPaid } from "../integrations/types";
import { copyToNotion } from "../notion-copy";
import { isSample } from "../store/sample";
import { addJobOnce, getInvoice, updateInvoice } from "../store/invoices";
import { getSettings } from "../store/settings";
import { currentShop, tenantId } from "../tenant";
import { askOwner, billLine, contactOf, getBill, leftInr, openBills, recordAction, type Bill } from "./books";
import { approachFor, memories, NO_MEMORY, wordsFor } from "./memory";
import { buildNotice } from "./notice";
import { suggestPlan, type PlanPart } from "./plan-parts";
import { dayDiff, dayKey, inSendWindow, NEEDS_OWNER, nextSendTime, nextStage, parseStageDays, reminderKey, STAGES, type ReminderKind, type Stage } from "./schedule";
import { deliver, SendError } from "./send";
import { messageText, payButton } from "./text";

/** Follow-ups on unpaid bills: what is due (planReminders) and sending one (sendReminder). */

export interface ReminderJob {
  invoiceId: string;
  kind: ReminderKind;
  /** Owner's or agent's own words, kind "manual" only. */
  text?: string;
  /** The owner said yes to this one (final, notice, plan). */
  approved?: boolean;
  /** From a confirmed list (bulk.ts): the list, and what was open when the owner saw it. */
  fromList?: string;
  leftPaise?: number;
}

const STAGE_NAME: Record<ReminderKind, string> = { polite: "Pehla reminder", firm: "Doosra reminder", final: "Aakhri reminder", notice: "Formal notice", followup: "Wade ke baad ka follow-up", manual: "Reminder", plan: "Hisson ka plan" };
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

/** Why a message must not go out now, in the owner's words. Null = may go. */
export function holdReason({ inv, customer }: Bill, kind: ReminderKind): string | null {
  if (isSample(inv)) return "This is a sample bill";
  if (inv.status === "paid") return "Bill paid hai";
  if (inv.status === "cancelled") return "Bill cancel ho chuka hai";
  if (inv.status === "disputed") return "Bill par vivaad hai";
  if (inv.status !== "sent" && inv.status !== "part_paid") return "Bill abhi bheja nahi gaya";
  if (inv.paidPaise >= inv.amountPaise) return "Bill paid hai";
  if (customer.pauseReason) return customer.pauseReason === "dispute" ? "Customer ka vivaad chal raha hai" : "Customer naraz hai, messages band hain";
  if (kind === "plan" || kind === "followup") return null;
  if (inv.pauseReason === "promise") return `Customer ne ${inv.promisedOn ? day(inv.promisedOn) : "tareekh"} ka wada kiya hai`;
  if (inv.pauseReason) return "Aapke faisle ka intezaar hai";
  return null;
}

/** Queue one reminder for its next allowed time. The key (invoice, stage, date) makes a repeat impossible. */
export async function queueReminder(db: Db, job: ReminderJob, now: Date): Promise<{ queued: boolean; at: Date }> {
  const at = nextSendTime(now);
  const queued = await addJobOnce(db, { kind: "reminder.send", key: reminderKey(job.invoiceId, job.kind, dayKey(at)), payload: job, runAt: at });
  return { queued, at };
}

/** Look at every open bill and queue what is due. Runs with every worker tick; repeats change nothing. */
export async function planReminders(db: Db, now: Date): Promise<void> {
  const days = parseStageDays((await getSettings(db)).stageDays);
  const on = dayKey(nextSendTime(now));
  const known = await memories(db, on);
  const waiting = await db.select({ id: sql<string>`${jobs.payload}->>'invoiceId'` }).from(jobs).where(and(eq(jobs.workspace, tenantId()), eq(jobs.kind, "reminder.send"), eq(jobs.status, "queued")));
  // A reminder that failed waits for the owner instead of failing again every day.
  const failed = await db.select({ id: decisions.invoiceId }).from(decisions).where(and(eq(decisions.workspace, tenantId()), eq(decisions.kind, "failed_job"), eq(decisions.status, "open")));
  const busy = new Set([...waiting, ...failed].map((w) => w.id));

  for (const bill of await openBills(db)) {
    const { inv } = bill;
    if (busy.has(inv.id) || bill.customer.pauseReason || isSample(inv)) continue;
    // A promise is followed up the day after it.
    if (inv.pauseReason === "promise") {
      if (!inv.promisedOn || inv.promisedOn >= on) continue;
      const m = known.get(inv.customerId) ?? NO_MEMORY;
      if (m.brokenPromises < 2 || inv.plan) {
        await queueReminder(db, { invoiceId: inv.id, kind: "followup" }, now);
        continue;
      }
      // Another friendly follow-up has not worked twice, so the owner picks what comes next.
      const parts = suggestPlan(inv.amountPaise - inv.paidPaise, on);
      const next = inv.stage === "polite" || !inv.stage ? "firm" : "final";
      await updateInvoice(db, inv.id, { pauseReason: "broken" });
      await askOwner(db, {
        kind: "broken_promises",
        key: `broken:${inv.id}:${inv.promisedOn}`,
        customerId: inv.customerId,
        invoiceId: inv.id,
        title: `${m.brokenPromises} wade toote: ${billLine(bill)}`,
        detail: `${m.kept} wade nibhaye, ${m.brokenPromises} toote. Hisson mein lein (${parts.map((p) => `${formatINR(p.amountPaise / 100)} ${day(p.dueOn)}`).join(", ")}), ya seedhe ${STAGE_NAME[next].toLowerCase()} bhejein?`,
        payload: { parts, next },
      });
      continue;
    }
    if (inv.pauseReason) continue;
    const stage = nextStage(inv, on, approachFor(known.get(inv.customerId) ?? NO_MEMORY, days).days);
    if (!stage) continue;
    if (!NEEDS_OWNER.has(stage)) {
      await queueReminder(db, { invoiceId: inv.id, kind: stage }, now);
      continue;
    }
    await askOwner(db, {
      kind: stage === "notice" ? "send_notice" : "send_final",
      key: `stage:${inv.id}:${stage}`,
      customerId: inv.customerId,
      invoiceId: inv.id,
      title: `${STAGE_NAME[stage]} bhejein? ${billLine(bill)}`,
      detail: `${dayDiff(inv.dueOn, on)} din late. ${stage === "notice" ? "Notice padhkar haan karein." : "Aakhri reminder aapki haan ke bina nahi jaata."}`,
    });
  }
}

/** What the payment provider shows right now. It never marks money received; it only stops a wrong reminder. */
export async function paidAtProvider(io: Integrations, inv: InvoiceRow): Promise<boolean> {
  if (!inv.providerId) return false;
  if (inv.provider === "paypal") {
    const r = await io.paypal.getInvoice(inv.providerId);
    if (!r.ok) throw new SendError({ ...r.error, message: `Payment check nahi hua: ${r.error.message}` });
    return isPaypalPaid(r.value.status);
  }
  const r = await io.razorpay.getLink(inv.providerId);
  if (!r.ok) throw new SendError({ ...r.error, message: `Payment check nahi hua: ${r.error.message}` });
  return r.value.status === "paid";
}

async function mirror(db: Db, io: Integrations, id: string): Promise<void> {
  const inv = await getInvoice(db, id);
  const problem = inv ? await copyToNotion(io, inv) : null;
  if (problem) console.warn("[collect]", problem);
}

/** Send one queued reminder. Returns a later time when it must wait. Throws to be retried. */
export async function sendReminder(db: Db, io: Integrations, key: string, job: ReminderJob, now: Date): Promise<{ again: Date } | null> {
  if (!inSendWindow(now)) return { again: nextSendTime(now) };
  const about = async () => getBill(db, job.invoiceId);
  let bill = await about();
  if (!bill) return null;
  const { customerId } = bill.inv;
  const ref = { customerId, invoiceId: job.invoiceId };
  const late = Math.max(0, dayDiff(bill.inv.dueOn, dayKey(now)));
  const trigger = job.kind === "followup" ? `${bill.inv.promisedOn ? day(bill.inv.promisedOn) : "Wade"} ka wada nikal gaya` : job.kind === "plan" ? "Aapne hisson ka plan approve kiya" : job.fromList ? "Aapne list dekhkar haan kaha" : job.kind === "manual" ? "Aapne yaad dilane ko kaha" : `Bill ${late} din late`;
  const skip = async (why: string) => {
    await recordAction(db, ref, { what: `${STAGE_NAME[job.kind]} roka`, trigger, rule: "Bhejne se pehle bill dobara dekha jaata hai", result: `${why}, isliye kuch nahi bheja` });
    return null;
  };

  let hold = holdReason(bill, job.kind);
  if (hold) return skip(hold);
  if (NEEDS_OWNER.has(job.kind) && !job.approved) return skip("Aapki haan nahi mili");
  if (await paidAtProvider(io, bill.inv)) {
    await updateInvoice(db, job.invoiceId, { pauseReason: "paid_claim" });
    await askOwner(db, { ...ref, kind: "confirm_payment", key: `paid:${job.invoiceId}:provider`, title: `Payment aaya? ${billLine(bill)}`, detail: `${bill.inv.provider === "paypal" ? "PayPal" : "Razorpay"} is link ko paid dikhata hai, par khate mein confirmation nahi pahunchi.` });
    return skip("Payment provider ise paid dikhata hai");
  }
  // A payment or a dispute can land during the check above, so look once more right before sending.
  bill = (await about())!;
  hold = holdReason(bill, job.kind);
  if (hold) return skip(hold);

  const { inv, customer } = bill;
  // One reminder a day, whoever asked for it: the schedule, the agent or a confirmed list.
  if (!job.approved && inv.lastReminderOn === dayKey(now)) return skip("Aaj reminder ja chuka hai");
  if (job.leftPaise !== undefined && job.leftPaise !== inv.amountPaise - inv.paidPaise) return skip("List banne ke baad baaki amount badal gaya");
  const known = (await memories(db, dayKey(now))).get(customerId) ?? NO_MEMORY;
  const how = approachFor(known, parseStageDays((await getSettings(db)).stageDays));
  const to = contactOf(customer);
  const business = currentShop().name;
  const amountInr = leftInr(inv);
  const plan = (inv.plan as PlanPart[] | null) ?? [];
  const text = job.kind === "manual" && job.text
    ? job.text
    : messageText(wordsFor(job.kind === "manual" ? "polite" : job.kind, how.tone), customer.language, { name: to.name, business, amountInr, work: inv.description, invoiceId: inv.id, dueOn: inv.dueOn, payUrl: inv.payUrl, promisedOn: inv.promisedOn, plan });
  const notice = job.kind === "notice" ? await buildNotice(db, inv.id, now) : null;
  const sent = await deliver(db, io, {
    key,
    ...ref,
    kind: job.kind,
    phone: to.phone,
    email: to.email,
    prefer: known.channel ?? undefined,
    subject: notice ? `Formal notice: ${inv.id}, ${formatINR(amountInr)}` : `${inv.description}: ${formatINR(amountInr)} (${inv.id})`,
    text,
    // The notice itself is the document; a chat only gets the short cover.
    ...(notice ? { emailText: `${text}\n\n----------\n\n${notice.text}` } : {}),
    button: payButton(customer.language, inv.payUrl),
    template: job.kind === "final" || job.kind === "notice" || job.kind === "plan" ? null : { "1": to.name, "2": formatINR(amountInr), "3": inv.id, "4": inv.payUrl ?? "" },
  }, now);
  // The notice must arrive as a document, so a cover in a chat is always followed by the email.
  if (notice && sent.channel !== "email") {
    await deliver(db, io, { key: `${key}:doc`, ...ref, kind: "notice", emailOnly: true, phone: null, email: to.email, subject: `Formal notice: ${inv.id}, ${formatINR(amountInr)}`, text, emailText: `${text}\n\n----------\n\n${notice.text}`, template: null }, now);
  }

  const patch: Parameters<typeof updateInvoice>[2] = { lastReminderOn: dayKey(now) };
  if ((STAGES as readonly string[]).includes(job.kind)) patch.stage = job.kind as Stage;
  if (job.kind === "followup") {
    const next = plan.find((p) => p.dueOn > dayKey(now));
    Object.assign(patch, next ? { promisedOn: next.dueOn } : { pauseReason: null, promisedOn: null, plan: null });
  }
  await updateInvoice(db, inv.id, patch);
  const rule: Record<ReminderKind, string> = {
    polite: "Due date ke baad pehle narm reminder",
    firm: "Jawab na aaye to doosra reminder",
    final: "Aakhri reminder sirf aapki haan se",
    notice: "Formal notice sirf aapki haan se",
    followup: "Wade ke agle din ek follow-up",
    manual: "Ek bill par din mein ek reminder",
    plan: "Hisson ka plan sirf aapki haan se",
  };
  await recordAction(db, ref, { what: `${STAGE_NAME[job.kind]}: ${billLine(bill)}`, trigger, rule: how.why && !job.approved ? `${rule[job.kind]}. ${how.why}` : rule[job.kind], result: `${sent.how} se bheja` });
  await mirror(db, io, inv.id);
  return null;
}
