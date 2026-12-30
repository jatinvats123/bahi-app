import "server-only";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { deliverInvoice, worthRetrying } from "./billing/deliver-invoice";
import { ensureLink } from "./billing/links";
import { reconcile } from "./billing/reconcile";
import { JOB_NAME, REGULAR } from "./status";
import { getDb, type Db } from "./db/client";
import { pollEmailReplies } from "./collect/inbox";
import { closeDecisions, askOwner, recordAction } from "./collect/books";
import { sendReminder, type ReminderJob } from "./collect/remind";
import { planWork } from "./collect/plan";
import { deliver, SendError, StoppedError } from "./collect/send";
import { sendReceipt } from "./collect/thank";
import { runWhatsappIn } from "./collect/whatsapp";
import { sendSummary } from "./collect/summary";
import { approvals, invoices, jobs, messages, settings } from "./db/schema";
import { getEnv } from "./env";
import { formatINR } from "./format";
import { swytchcodeHitlStatus } from "./guardrails/live";
import { sendWaitingAlerts } from "./guardrails/alert-mail";
import { getApprovalStore } from "./guardrails/approvals";
import { getIntegrations } from "./integrations";
import type { CreateLinkInput, Integrations } from "./integrations/types";
import { copyToNotion } from "./notion-copy";
import { isConnected } from "./store/connections";
import { allShopIds } from "./store/shops";
import { asTenant, GUEST_SHOP, tenantId } from "./tenant";
import { addJob, addJobOnce, getInvoice, getInvoiceRow, updateInvoice } from "./store/invoices";

/**
 * Work that must happen even if a run or the browser is gone. Rows in `jobs`, picked up one at a
 * time (SKIP LOCKED, so several servers can share the table). A failure is retried 3 times with
 * backoff, then shown to the owner; while a provider is down it is tried for about two hours first.
 * A missing connection is shown at once. A shop whose emergency stop is on keeps its jobs queued. Each job runs for the shop in its row (asTenant).
 */

const RETRIES = 3;
/** A provider that does not answer gets more time: 30 s, 1 min, 2 min ... about two hours in all. */
const OUTAGE_RETRIES = 8;
const HOUR_MS = 3_600_000;
/** Longer than the 10-minute repeat policy, so a retry after a lost reply is not blocked by it. */
const LINK_RETRY_MS = 11 * 60_000;
const NATIVE_CHECK_MS = 2 * 60_000;
const NATIVE_GRACE_MS = 45 * 60_000;

type LinkJob = { invoiceId: string; input: CreateLinkInput };
type NativeJob = { invoiceId: string; approvalId: string; requestId: string | null };

type Next = { done: true } | { done: false; at: Date };
const DONE: Next = { done: true };

const POLL_MS = 5 * 60_000;

async function runJob(db: Db, io: Integrations, kind: string, key: string, payload: unknown, now: Date): Promise<Next> {
  switch (kind) {
    case "reminder.send": {
      const wait = await sendReminder(db, io, key, payload as ReminderJob, now);
      return wait ? { done: false, at: wait.again } : DONE;
    }
    case "inbox.poll":
      await pollEmailReplies(db, io);
      return { done: false, at: new Date(Date.now() + POLL_MS) };
    case "whatsapp.in":
      await runWhatsappIn(db, io, (payload as { messageId: string }).messageId, now);
      return DONE;
    case "reconcile": {
      const r = await reconcile(db, io, now);
      if (r.recovered || r.flagged) console.log(`[reconcile] ${tenantId()}: ${r.checked} checked, ${r.recovered} recovered, ${r.flagged} flagged`);
      return { done: false, at: new Date(now.getTime() + HOUR_MS) };
    }
    case "invoice.deliver": {
      const { invoiceId } = payload as { invoiceId: string };
      const row = await getInvoiceRow(db, invoiceId);
      if (!row?.payUrl || row.status !== "draft") return DONE;
      const sent = await deliverInvoice(db, io, invoiceId, now);
      await recordAction(db, { customerId: row.customerId, invoiceId }, { what: `Bill bheja: ${invoiceId}`, trigger: "Pehli baar message nahi gaya tha", rule: "Line mein rakha kaam khud dobara hota hai", result: `${sent.how} se bheja` });
      const inv = await getInvoice(db, invoiceId, now);
      if (inv) await copyToNotion(io, inv);
      return DONE;
    }
    case "receipt.send":
      await sendReceipt(db, io, payload as { invoiceId: string; paymentId: string; amountPaise: number }, now);
      return DONE;
    case "slack.post": {
      const p = payload as { kind: "update" | "alert"; text: string };
      const r = p.kind === "alert" ? await io.slack.postAlert(p.text) : await io.slack.postOps(p.text);
      if (!r.ok) throw new SendError(r.error);
      return DONE;
    }
    case "whatsapp.fallback": {
      // WhatsApp took the message and later said it was not delivered: send the same text by email.
      const [m] = await db.select().from(messages).where(and(eq(messages.id, (payload as { messageId: string }).messageId), eq(messages.workspace, tenantId())));
      const inv = m?.invoiceId ? await getInvoice(db, m.invoiceId, now) : null;
      if (!m || !inv || (m.kind !== "receipt" && (inv.status === "paid" || inv.status === "disputed" || inv.status === "cancelled"))) return DONE;
      await deliver(db, io, { key, customerId: inv.clientId, invoiceId: inv.id, kind: m.kind ?? "manual", emailOnly: true, phone: null, email: inv.clientEmail, subject: `${inv.description} (${inv.id})`, text: m.body, template: null }, now);
      await recordAction(db, { customerId: inv.clientId, invoiceId: inv.id }, { what: `Reminder email se bheja: ${inv.clientName}`, trigger: "WhatsApp par message nahi pahuncha", rule: "WhatsApp na chale to email", result: "Email bheja" });
      return DONE;
    }
    case "summary.send":
      await sendSummary(db, io, key, now);
      return DONE;
    case "payment.confirm": {
      // Fetching the link through Swytchcode teaches the refund policy (returned_by) this payment id.
      const p = payload as { invoiceId: string; linkId: string; paymentId: string; amountPaise: number };
      const link = await io.razorpay.getLink(p.linkId);
      if (!link.ok) throw new SendError(link.error);
      const row = await getInvoiceRow(db, p.invoiceId);
      const inv = await getInvoice(db, p.invoiceId);
      if (row && inv?.status === "paid" && row.status === "paid") {
        await updateInvoice(db, p.invoiceId, { pauseReason: null, promisedOn: null, plan: null });
        await closeDecisions(db, { invoiceId: p.invoiceId }, "paid");
      }
      if (!row || !inv || tenantId() === GUEST_SHOP) return DONE;
      await addJobOnce(db, { kind: "receipt.send", key: `receipt:${p.paymentId}`, payload: { invoiceId: p.invoiceId, paymentId: p.paymentId, amountPaise: p.amountPaise } });
      const copy = await copyToNotion(io, inv);
      const slack = !(await isConnected("slack", db)) ? null : await io.slack.postOps(`Payment received: ${inv.clientName} ${formatINR(p.amountPaise / 100)} (${inv.id}). ${inv.status === "paid" ? "Paid in full." : `Still open: ${formatINR(inv.amountInr - inv.paidInr)}.`}`);
      if (copy || slack?.ok === false) console.warn("[jobs] payment recorded, but not everyone was told:", copy, slack?.ok === false ? slack.error.message : "");
      return DONE;
    }
    case "link.ensure": {
      const { invoiceId, input } = payload as LinkJob;
      const row = await getInvoiceRow(db, invoiceId);
      if (!row || row.providerId || row.status !== "draft") return DONE;
      const r = await ensureLink(io.razorpay, input, {}, { mayExist: true });
      if (r.state === "unknown") return { done: false, at: new Date(Date.now() + LINK_RETRY_MS) };
      if (r.state !== "ready") throw new SendError(r.error);
      // The owner already asked for this bill, so it goes out as soon as the link is there.
      await updateInvoice(db, invoiceId, { providerId: r.link.id, payUrl: r.link.url });
      if (tenantId() !== GUEST_SHOP) await addJob(db, { kind: "invoice.deliver", key: `invoice:${invoiceId}`, payload: { invoiceId } });
      return DONE;
    }
    case "native.check": {
      // Swytchcode runs an approved call by itself. Look for its result; never create it here.
      const { invoiceId, approvalId, requestId } = payload as NativeJob;
      const row = await getInvoiceRow(db, invoiceId);
      if (!row || row.status !== "awaiting_approval") return DONE;
      const store = getApprovalStore();
      const found = await findByReference(io, row.provider, row.referenceId);
      if (found) {
        if (row.provider === "paypal") {
          const sent = await io.paypal.sendInvoice(found.id);
          if (!sent.ok) throw new SendError(sent.error);
        }
        await updateInvoice(db, invoiceId, { providerId: found.id, payUrl: found.url, status: "sent" });
        await store.decide(approvalId, "approved", "Swytchcode");
        return DONE;
      }
      const status = requestId ? await swytchcodeHitlStatus(requestId) : null;
      // Swytchcode can take 30 minutes to run a call approved near the deadline, so give up only well after it.
      const record = await store.get(approvalId);
      const overdue = !record || Date.parse(record.expiresAt) + NATIVE_GRACE_MS < Date.now();
      if (overdue || status === "rejected" || status === "expired" || status === "failed") {
        if (status === "rejected") await store.decide(approvalId, "denied", "Swytchcode");
        else await store.expire(approvalId);
        await updateInvoice(db, invoiceId, { status: "cancelled" });
        return DONE;
      }
      return { done: false, at: new Date(Date.now() + NATIVE_CHECK_MS) };
    }
    default:
      throw new Error(`unknown job kind ${kind}`);
  }
}

export async function findByReference(io: Integrations, provider: "razorpay" | "paypal", referenceId: string): Promise<{ id: string; url: string | null } | null> {
  if (provider === "razorpay") {
    const r = await io.razorpay.findLink(referenceId);
    if (!r.ok) throw new SendError(r.error);
    return r.value ? { id: r.value.id, url: r.value.url } : null;
  }
  const r = await io.paypal.listInvoices({ pageSize: 100 });
  if (!r.ok) throw new SendError(r.error);
  const hit = r.value.invoices.find((i) => i.reference === referenceId);
  return hit ? { id: hit.id, url: hit.payUrl } : null;
}

/** For every shop: an approval that ran out while its run was gone (restart, crash) must not leave the invoice waiting. */
async function sweepExpired(db: Db): Promise<void> {
  await getApprovalStore().expireOverdue();
  const gone = await db.select({ record: approvals.record }).from(approvals).where(and(eq(approvals.status, "expired"), lt(approvals.expiresAt, sql`now() - interval '1 minute'`), sql`${approvals.expiresAt} > now() - interval '1 day'`));
  const ids = gone.flatMap((g) => (g.record as { via?: string; invoiceId?: string }).via === "bahi" ? ((g.record as { invoiceId?: string }).invoiceId ?? []) : []);
  if (ids.length) await db.update(invoices).set({ status: "cancelled" }).where(and(inArray(invoices.id, ids), eq(invoices.status, "awaiting_approval")));
}

/** Run every due job. Returns how many ran. `io` and `now` are only for tests. */
export async function runDueJobs(db: Db, io?: Integrations, now?: Date): Promise<number> {
  const clock = () => now ?? new Date();
  // First, and not a job: a stopped shop's jobs wait, its alerts do not.
  await sendWaitingAlerts(db, clock(), io).catch((e: unknown) => console.error("[jobs] alerts not sent", e));
  await sweepExpired(db);
  for (const id of await allShopIds(db)) {
    // One shop's trouble must not hold up the others.
    await asTenant(id, () => planWork(db, clock()), db).catch((e: unknown) => console.error(`[jobs] planning for ${id} failed`, e));
  }
  // Visitors' links are checked too, so a missed webhook never leaves a paid demo bill open.
  await asTenant(GUEST_SHOP, async () => void (await addJobOnce(db, { kind: "reconcile", key: `reconcile:${GUEST_SHOP}`, payload: {}, runAt: clock() })), db).catch((e: unknown) => console.error("[jobs] visitor check not planned", e));
  let ran = 0;
  for (; ran < 50; ran++) {
    // Taking a job pushes run_at forward, so a crash mid-job means a retry, not a lost job.
    const [job] = await db
      .update(jobs)
      .set({ attempts: sql`${jobs.attempts} + 1`, runAt: sql`now() + interval '5 minutes'` })
      .where(eq(jobs.id, sql`(select id from jobs where status = 'queued' and run_at <= ${clock().toISOString()}::timestamptz
          and workspace not in (select ${settings.workspace} from ${settings} where ${settings.stopped}) order by run_at limit 1 for update skip locked)`))
      .returning();
    if (!job) break;
    try {
      const next = await asTenant(job.workspace, () => runJob(db, io ?? getIntegrations(), job.kind, job.key, job.payload, clock()), db);
      await db.update(jobs).set(next.done ? { status: "done", lastError: null } : { runAt: next.at, attempts: 0 }).where(eq(jobs.id, job.id));
    } catch (e) {
      if (e instanceof StoppedError) {
        // The owner pressed stop while this job was running: not a failure, it waits.
        await db.update(jobs).set({ attempts: job.attempts - 1, runAt: clock(), lastError: null }).where(eq(jobs.id, job.id));
        continue;
      }
      const message = e instanceof Error ? e.message : String(e);
      console.error(`[jobs] ${job.kind} ${job.key} failed (try ${job.attempts})`, message);
      // Without the account every retry fails the same way, so the owner hears about it now.
      const unconnected = e instanceof SendError && e.error.kind === "not_connected";
      const outage = e instanceof SendError && worthRetrying(e.error);
      const lastError = `[${e instanceof SendError ? e.error.kind : "unknown"}] ${message}`.slice(0, 500);
      if (REGULAR.has(job.kind) && !unconnected) {
        // It comes round again anyway; the status page shows the trouble.
        await db.update(jobs).set({ lastError, attempts: Math.min(job.attempts, OUTAGE_RETRIES), runAt: new Date(clock().getTime() + Math.min(HOUR_MS, 30_000 * 2 ** job.attempts)) }).where(eq(jobs.id, job.id));
        continue;
      }
      const failed = unconnected || job.attempts > (outage ? OUTAGE_RETRIES : RETRIES);
      await db.update(jobs).set({ status: failed ? "failed" : "queued", lastError, runAt: new Date(clock().getTime() + 15_000 * 2 ** job.attempts) }).where(eq(jobs.id, job.id));
      if (outage && !failed && job.attempts === 1) {
        const about = job.payload as { invoiceId?: string };
        await asTenant(job.workspace, async () => {
          const bill = about.invoiceId ? await getInvoice(db, about.invoiceId, clock()) : null;
          await recordAction(db, { customerId: bill?.clientId, invoiceId: bill?.id }, { what: `${JOB_NAME[job.kind] ?? "Kaam"} abhi nahi hua${bill ? `: ${bill.clientName}, ${bill.id}` : ""}`, trigger: "Saamne se jawab nahi aa raha", rule: "Kaam line mein rehta hai aur khud dobara hota hai", result: "Thodi der mein phir koshish" });
        }, db);
      }
      if (failed) {
        const p = job.payload as { invoiceId?: string };
        await asTenant(job.workspace, async () => {
          const bill = p.invoiceId ? await getInvoice(db, p.invoiceId, clock()) : null;
          await askOwner(db, { kind: "failed_job", key: `job:${job.id}`, customerId: bill?.clientId, invoiceId: bill?.id, title: `${JOB_NAME[job.kind] ?? "Kaam"} nahi hua${bill ? `: ${bill.clientName}, ${bill.id}` : ""}`, detail: unconnected ? "Ye account connect nahi hai. Settings mein connect karein, phir haan karein." : e instanceof SendError ? `${job.attempts - 1} baar dobara koshish ki, par nahi hua. Haan karein to phir koshish hogi.` : `${job.attempts - 1} baar dobara koshish ki. ${message.slice(0, 200)}`, payload: { jobId: job.id, ...(unconnected ? { connect: true } : {}) } });
        }, db);
      }
    }
  }
  return ran;
}

let running: Promise<unknown> | null = null;

/** Start the worker now without making the caller wait. Only one runs at a time per process. */
export function runJobsSoon(): void {
  if (getEnv().DEMO_PUBLIC) return;
  running ??= getDb()
    .then((db) => runDueJobs(db))
    .catch((e: unknown) => console.error("[jobs] worker failed", e))
    .finally(() => (running = null));
}

const TIMER = Symbol.for("bahi.jobs.timer");

/** Called once from src/instrumentation.ts. */
export function startJobWorker(everyMs = 15_000): void {
  const g = globalThis as typeof globalThis & { [TIMER]?: NodeJS.Timeout };
  if (g[TIMER] || getEnv().DEMO_PUBLIC) return;
  g[TIMER] = setInterval(runJobsSoon, everyMs);
  g[TIMER].unref();
}

