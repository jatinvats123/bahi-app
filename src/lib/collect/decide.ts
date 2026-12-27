import "server-only";
import { and, desc, eq, like } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { decisions, jobs, messages, type DecisionRow } from "../db/schema";
import type { Integrations } from "../integrations/types";
import { copyToNotion } from "../notion-copy";
import { getInvoice, markPaidByOwner, updateInvoice } from "../store/invoices";
import { tenantId } from "../tenant";
import { REPLY_LABELS } from "./classify";
import { recordAction } from "./books";
import { ConfirmedDraftSchema, issueDraft, reopenDraft } from "./drafts";
import type { PlanPart } from "./plan-parts";
import { queueReminder } from "./remind";
import { clearCustomerPause, correctReply } from "./replies";

/** The owner answers an open question. Each question is answered once. */

export const AnswerSchema = z.object({
  answer: z.enum(["yes", "no"]).optional(),
  /** unclear_reply: what it really meant. */
  label: z.enum(REPLY_LABELS).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** broken_promises: parts, or the next firmer message. "no" goes on as before. */
  choice: z.enum(["plan", "firm"]).optional(),
  /** draft_invoice: the fields as the owner sees them. */
  draft: ConfirmedDraftSchema.optional(),
});
export type Answer = z.infer<typeof AnswerSchema>;
type Said = { ok: boolean; message: string };

const no = (message: string): Said => ({ ok: false, message });
const yes = (message: string): Said => ({ ok: true, message });

/** Questions staff may answer. Everything else sends something, takes a payment or gives an approval. */
const STAFF_MAY = new Set<DecisionRow["kind"]>(["unclear_reply"]);

export async function answerDecision(db: Db, io: Integrations, id: string, a: Answer, by: { role: "owner" | "staff" }, now = new Date()): Promise<Said> {
  const mine = and(eq(decisions.id, id), eq(decisions.workspace, tenantId()));
  const [d] = await db.select().from(decisions).where(mine);
  if (!d) return no("Ye sawaal nahi mila.");
  if (by.role !== "owner" && !STAFF_MAY.has(d.kind)) return no("Ye faisla sirf owner le sakte hain.");
  // Check the answer before claiming the question, so a wrong form can be sent again.
  if (d.kind === "unclear_reply") {
    if (!a.label) return no("Batayein ki jawab ka matlab kya tha.");
    if (a.label === "promise" && !a.date) return no("Wade ki tareekh chunein.");
  } else if (d.kind === "broken_promises" && (a.choice || a.answer === "no")) {
    // Either is a full answer.
  } else if (!a.answer || d.kind === "broken_promises") return no("Haan ya nahi chahiye.");
  if (d.kind === "draft_invoice" && a.answer === "yes" && !a.draft) return no("Client, amount aur due date poore karein.");

  const hit = await db
    .update(decisions)
    .set({ status: "done", answer: a.label ?? a.choice ?? a.answer ?? null, decidedAt: now })
    .where(and(mine, eq(decisions.status, "open")))
    .returning({ id: decisions.id });
  if (!hit.length) return no("Is par faisla pehle hi ho chuka hai.");
  try {
    const said = await act(db, io, d, a, now);
    // The same question may come up again later (a reminder resumed after a no).
    // A mismatch the owner has seen is not asked again unless the numbers change.
    if (d.kind !== "mismatch") await db.update(decisions).set({ key: `${d.key}#${id}` }).where(and(mine, eq(decisions.status, "done")));
    return said;
  } catch (e) {
    await db.update(decisions).set({ status: "open", answer: null, decidedAt: null }).where(mine);
    throw e;
  }
}

async function act(db: Db, io: Integrations, d: DecisionRow, a: Answer, now: Date): Promise<Said> {
  const ref = { customerId: d.customerId, invoiceId: d.invoiceId };
  const said = a.answer === "yes";
  const why = (what: string, rule: string, result: string) => recordAction(db, ref, { what, trigger: `Aapka jawab: ${said ? "haan" : "nahi"}`, rule, result });
  const inv = d.invoiceId;

  switch (d.kind) {
    case "unclear_reply":
      await correctReply(db, io, d.replyId!, a.label!, a.date ?? null);
      return yes("Samajh gaya. Aage isi se seekhenge.");

    case "confirm_payment": {
      if (!inv) return no("Bill nahi mila.");
      if (!said) {
        await updateInvoice(db, inv, { pauseReason: null });
        await why(d.title, "Paisa nahi mila to reminder wapas chalu", "Reminder phir se chalenge");
        return yes("Theek hai, reminder phir se chalenge.");
      }
      const part = (d.payload as { amountPaise?: number }).amountPaise;
      await markPaidByOwner(db, inv, now, part);
      await updateInvoice(db, inv, { pauseReason: null, promisedOn: null });
      const after = await getInvoice(db, inv, now);
      if (after) await copyToNotion(io, after);
      await why(d.title, "Paid sirf webhook ya aapki haan se", after?.status === "paid" ? "Bill paid likha" : "Aadha payment likha");
      return yes("Khate mein likh diya.");
    }

    case "part_plan": {
      if (!inv) return no("Bill nahi mila.");
      if (!said) {
        await updateInvoice(db, inv, { pauseReason: null });
        await why(d.title, "Plan aapki haan ke bina nahi jaata", "Plan nahi bheja, reminder chalu");
        return yes("Plan nahi bheja. Reminder phir se chalenge.");
      }
      const parts = (d.payload as { parts: PlanPart[] }).parts;
      await updateInvoice(db, inv, { pauseReason: "promise", promisedOn: parts[0]!.dueOn, plan: parts });
      await queueReminder(db, { invoiceId: inv, kind: "plan", approved: true }, now);
      await why(d.title, "Plan sirf aapki haan se", "Plan bhejne ki line mein");
      return yes("Plan bhej rahe hain.");
    }

    case "broken_promises": {
      if (!inv) return no("Bill nahi mila.");
      const { parts, next } = d.payload as { parts: PlanPart[]; next: "firm" | "final" };
      if (a.choice === "plan") {
        await updateInvoice(db, inv, { pauseReason: "promise", promisedOn: parts[0]!.dueOn, plan: parts });
        await queueReminder(db, { invoiceId: inv, kind: "plan", approved: true }, now);
        await recordAction(db, ref, { what: d.title, trigger: "Aapne hisson ka plan chuna", rule: "2 wade tootne par faisla aapka", result: "Plan bhejne ki line mein" });
        return yes("Plan bhej rahe hain.");
      }
      await updateInvoice(db, inv, { pauseReason: null, promisedOn: null });
      if (a.choice === "firm") await queueReminder(db, { invoiceId: inv, kind: next, approved: true }, now);
      await recordAction(db, ref, { what: d.title, trigger: a.choice === "firm" ? "Aapne agla reminder chuna" : "Aapne kaha pehle jaisa", rule: "2 wade tootne par faisla aapka", result: a.choice === "firm" ? "Reminder bhejne ki line mein" : "Reminder apne samay par" });
      return yes(a.choice === "firm" ? "Reminder bhej rahe hain." : "Theek hai, reminder apne samay par chalenge.");
    }

    case "mismatch":
      await why(d.title, "Hisaab na mile to sirf aap badal sakte hain", "Aapne dekh liya");
      return yes("Theek hai. Amount badla to phir batayenge.");

    case "send_final":
    case "send_notice": {
      if (!inv) return no("Bill nahi mila.");
      if (!said) {
        await updateInvoice(db, inv, { pauseReason: "owner" });
        await why(d.title, "Aapki haan ke bina nahi jaata", "Is bill ke automatic reminder band");
        return yes("Nahi bheja. Is bill ke automatic reminder band kar diye.");
      }
      const q = await queueReminder(db, { invoiceId: inv, kind: d.kind === "send_notice" ? "notice" : "final", approved: true }, now);
      return yes(q.at <= now ? "Bhej rahe hain." : "Subah 9 baje jayega (Som se Shani, 9 se 7).");
    }

    case "dispute":
    case "angry": {
      if (!said) return yes("Reminder band hi rahenge.");
      if (d.customerId) await clearCustomerPause(db, d.customerId, d.kind === "dispute" ? inv : null);
      await why(d.title, "Aap hi reminder wapas chalu kar sakte hain", "Reminder phir se chalu");
      return yes("Suljh gaya. Reminder phir se chalenge.");
    }

    case "draft_invoice": {
      if (!said) return yes("Draft hata diya.");
      const draft = a.draft!;
      // A large bill can wait minutes for approval, so the answer does not wait for it.
      void issueDraft(db, io, draft, now).then(
        (r) => (r.ok ? undefined : reopenDraft(db, d.id, r.message)),
        (e: unknown) => {
          console.error("[drafts] sending failed", e);
          return reopenDraft(db, d.id, "Bhejte waqt gadbad hui. Dobara koshish karein.");
        },
      );
      return yes("Bhej rahe hain. Activity mein dikhega.");
    }

    case "failed_job": {
      const jobId = (d.payload as { jobId: number }).jobId;
      const ownJob = and(eq(jobs.id, jobId), eq(jobs.workspace, tenantId()));
      const [job] = await db.select().from(jobs).where(ownJob);
      if (!said || !job) return yes("Theek hai, chhod diya.");
      // "Not sure it went out" was the owner's call to make; they made it.
      await db.update(messages).set({ status: "failed" }).where(and(eq(messages.workspace, tenantId()), like(messages.id, `out:${job.key}%`), eq(messages.status, "sending")));
      await db.update(jobs).set({ status: "queued", attempts: 0, runAt: now, lastError: null }).where(ownJob);
      return yes("Dobara koshish kar rahe hain.");
    }
  }
}

/** The newest draft waiting for a yes, for "haan" on WhatsApp. */
export async function latestDraft(db: Db): Promise<DecisionRow | null> {
  const [d] = await db.select().from(decisions).where(and(eq(decisions.workspace, tenantId()), eq(decisions.kind, "draft_invoice"), eq(decisions.status, "open"))).orderBy(desc(decisions.createdAt)).limit(1);
  return d ?? null;
}
