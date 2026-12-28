import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getBill } from "./collect/books";
import type { Db } from "./db/client";
import { jobs, type JobRow } from "./db/schema";
import { telegramMissing } from "./integrations/telegram/live";
import { whatsappMissing } from "./integrations/twilio/live";
import { getEnv } from "./env";
import { connectionMap } from "./store/connections";
import { lastCalls } from "./store/provider-calls";
import { FIRST_SHOP, tenantId } from "./tenant";

/** Is everything Bahi depends on working, and what is waiting? In the owner's words. */

export interface ProviderStatus {
  id: string;
  name: string;
  does: string;
  state: "ok" | "trouble" | "off" | "unused";
  okAt: string | null;
  failedAt: string | null;
  problem: string | null;
}
export interface JobStatus {
  id: number;
  what: string;
  about: string | null;
  runAt: string;
  tries: number;
  problem: string | null;
}
export interface StatusData {
  providers: ProviderStatus[];
  waiting: JobStatus[];
  failed: JobStatus[];
  /** Jobs that repeat by themselves, e.g. the hourly check, with their next time. */
  regular: JobStatus[];
}

const PROVIDERS = [
  { id: "razorpay", name: "Razorpay", does: "Payment link aur paisa aane ki khabar" },
  { id: "telegram", name: "Telegram", does: "Customer aur aapko message" },
  { id: "twilio", name: "WhatsApp", does: "Customer aur aapko message" },
  { id: "gmail", name: "Gmail", does: "Email bhejna aur jawab padhna" },
  { id: "slack", name: "Slack", does: "Team ko khabar" },
] as const;

/** What went wrong, without technical words. */
const PROBLEM: Record<string, string> = {
  timeout: "Jawab nahi aaya",
  network: "Pahunch nahi paaye",
  provider: "Unke yahan dikkat thi",
  auth: "Sign in khatam ho gaya, dobara connect karein",
  not_connected: "Account connect nahi hai",
  not_found: "Jo dhoondha woh nahi mila",
  unknown: "Kaam nahi hua",
};

export const JOB_NAME: Record<string, string> = {
  "reminder.send": "Reminder",
  "inbox.poll": "Email ke jawab padhna",
  "whatsapp.in": "Chat message samajhna",
  "whatsapp.fallback": "Reminder email",
  "summary.send": "Subah ka hisaab",
  "payment.confirm": "Payment ki khabar",
  "receipt.send": "Customer ko raseed",
  "invoice.deliver": "Bill bhejna",
  "link.ensure": "Payment link",
  "native.check": "Approval ka pata karna",
  "slack.post": "Slack par khabar",
  reconcile: "Razorpay se milaan",
};
/** Start again by themselves, so they are never "failed" for good. */
export const REGULAR: ReadonlySet<string> = new Set(["inbox.poll", "reconcile"]);

export async function getStatus(db: Db): Promise<StatusData> {
  const connected = await connectionMap(db);
  const calls = await lastCalls(db);
  const providers = PROVIDERS.map((p): ProviderStatus => {
    const c = calls.get(p.id);
    const missing = p.id === "twilio" ? whatsappMissing : p.id === "telegram" ? telegramMissing : null;
    const ready = missing ? (getEnv().SWYTCH_MODE === "mock" ? tenantId() === FIRST_SHOP : missing().length === 0) : connected.get(p.id) === "connected";
    const trouble = Boolean(c?.failedAt && (!c.okAt || c.failedAt > c.okAt) && c.problem !== "not_found");
    return { ...p, state: !ready ? "off" : trouble ? "trouble" : c?.okAt ? "ok" : "unused", okAt: c?.okAt?.toISOString() ?? null, failedAt: trouble ? c!.failedAt!.toISOString() : null, problem: trouble ? (PROBLEM[c!.problem ?? "unknown"] ?? PROBLEM.unknown!) : null };
  });
  const rows = await db.select().from(jobs).where(and(eq(jobs.workspace, tenantId()), inArray(jobs.status, ["queued", "failed"]))).orderBy(asc(jobs.runAt)).limit(100);
  const view = async (j: JobRow): Promise<JobStatus> => {
    const id = (j.payload as { invoiceId?: string } | null)?.invoiceId;
    const bill = id ? await getBill(db, id) : null;
    return { id: j.id, what: JOB_NAME[j.kind] ?? "Kaam", about: bill ? `${bill.customer.name}, ${bill.inv.id}` : null, runAt: j.runAt.toISOString(), tries: j.attempts, problem: j.lastError ? (PROBLEM[/^\[(\w+)\]/.exec(j.lastError)?.[1] ?? "unknown"] ?? PROBLEM.unknown!) : null };
  };
  const all = (want: (j: JobRow) => boolean) => Promise.all(rows.filter(want).map(view));
  return { providers, waiting: await all((j) => j.status === "queued" && !REGULAR.has(j.kind)), failed: await all((j) => j.status === "failed"), regular: await all((j) => j.status === "queued" && REGULAR.has(j.kind)) };
}

/** Try a failed job again now. */
export async function retryJob(db: Db, id: number): Promise<boolean> {
  return (await db.update(jobs).set({ status: "queued", attempts: 0, runAt: new Date(), lastError: null }).where(and(eq(jobs.id, id), eq(jobs.workspace, tenantId()), eq(jobs.status, "failed"))).returning({ id: jobs.id })).length > 0;
}
