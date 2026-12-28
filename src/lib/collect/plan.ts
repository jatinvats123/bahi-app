import "server-only";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "../db/client";
import { messages } from "../db/schema";
import { isConnected } from "../store/connections";
import { addJobOnce } from "../store/invoices";
import { getSettings } from "../store/settings";
import { tenantId } from "../tenant";
import { planReminders } from "./remind";
import { dayKey, istAt } from "./schedule";

const SUMMARY_HOUR = 9;
/** A server that starts after this does not send the morning summary late. */
const SUMMARY_UNTIL = 12;

/** What the worker queues by itself: reminders, the email check and the morning summary. */
export async function planWork(db: Db, now: Date): Promise<void> {
  const workspace = tenantId();
  if ((await getSettings(db)).stopped) return;
  await planReminders(db, now);

  const today = dayKey(now);
  if (now < istAt(today, SUMMARY_UNTIL)) await addJobOnce(db, { kind: "summary.send", key: `summary:${workspace}:${today}`, payload: {}, runAt: istAt(today, SUMMARY_HOUR) });

  // Once an hour: does the ledger say the same as Razorpay?
  if (await isConnected("razorpay", db)) await addJobOnce(db, { kind: "reconcile", key: `reconcile:${workspace}`, payload: {}, runAt: now });

  // Email replies only matter once Bahi has written to someone.
  const [wrote] = await db.select({ id: messages.id }).from(messages).where(and(eq(messages.workspace, workspace), eq(messages.direction, "out"), eq(messages.channel, "email"), gt(messages.at, new Date(now.getTime() - 60 * 86_400_000)))).limit(1);
  if (wrote && (await isConnected("gmail", db))) await addJobOnce(db, { kind: "inbox.poll", key: `inbox.poll:${workspace}`, payload: {}, runAt: now });
}
