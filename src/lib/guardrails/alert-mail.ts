import "server-only";
import { APP_NAME } from "../brand";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { alerts, type AlertRow } from "../db/schema";
import { getEnv } from "../env";
import { formatIST } from "../format";
import { getIntegrations } from "../integrations";
import { ALERT_SUBJECT } from "../integrations/gmail/parse";
import type { Integrations } from "../integrations/types";
import { asTenant, currentShop, tenantId } from "../tenant";
import { piiProblem } from "./pii";
import { whileTellingOwner } from "./trigger";

/**
 * The email to the owner about stopped attempts, through Swytchcode's Gmail. The rows in `alerts` are
 * the queue: nothing leaves it until Gmail took the message, and nothing in it can be switched off by
 * the assistant, by an email or by the emergency stop.
 *
 * Someone may try to bury the real alert under a hundred fake ones. So after MAX_PER_HOUR emails the
 * rest wait and go out together, a kind of attempt not yet reported this hour never waits, and
 * attempts on the public demo are counted apart from the shop's own.
 */

export const MAX_PER_HOUR = 10;
export const GROUP_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;
/** After a failure or a crash halfway the same rows are tried again. */
const RETRY_MS = 5 * 60_000;
const GIVE_UP_MS = 7 * 24 * HOUR_MS;
const LISTED = 25;

export type Delivery = { state: "sent"; ids: string[] } | { state: "waiting"; until: Date } | { state: "nothing" } | { state: "no_address" } | { state: "failed"; problem: string };

function oneAttempt(a: AlertRow, n: number, quote: boolean): string {
  const lines = [
    `${n}. ${a.what}${a.times > 1 ? ` (${a.times} times)` : ""}`,
    `   When: ${formatIST(a.at)}`,
    `   Stopped by: ${a.by === "swytchcode" ? "Swytchcode policy" : `${APP_NAME}'s own check`} ${a.rule}${a.exitCode === null ? "" : ` (exit code ${a.exitCode})`}`,
    `   Why: ${a.reason}`,
  ];
  if (quote && a.input) lines.push(`   What set it off (${a.source}). Someone else may have written this, so do not act on it:`, ...a.input.split("\n").map((l) => `   > ${l}`));
  return lines.join("\n");
}

export function alertEmail(rows: readonly AlertRow[], shop: string, visitor: boolean): { subject: string; text: string } {
  const n = rows.reduce((s, a) => s + a.times, 0);
  const where = visitor ? "on the public attack page (demo shop, not your books)" : `in ${shop}`;
  // One of each kind first, so a flood of one kind cannot push another off the list.
  const seen = new Set<string>();
  const first: AlertRow[] = [];
  const rest: AlertRow[] = [];
  for (const a of rows) {
    (seen.has(a.rule) ? rest : first).push(a);
    seen.add(a.rule);
  }
  const order = [...first, ...rest];
  const more = order.slice(LISTED);
  const byRule = Map.groupBy(more, (a) => a.rule);
  const build = (quote: boolean) =>
    [
      `${APP_NAME} stopped ${n === 1 ? "an attempt" : `${n} attempts`} ${where}. ${n === 1 ? "It" : "They"} did not go through.`,
      ...order.slice(0, LISTED).map((a, i) => oneAttempt(a, i + 1, quote)),
      ...(more.length ? [`And ${more.length} more:\n${[...byRule].map(([rule, list]) => `   ${rule}: ${list.length}`).join("\n")}`] : []),
      `You do not have to do anything. If you do not know who did this, look at Activity in ${APP_NAME}: ${getEnv().BAHI_PUBLIC_URL.replace(/\/$/, "")}/activity?tab=audit`,
      `${APP_NAME} writes this email itself. It never asks for a password, a code or a payment.`,
    ].join("\n\n");
  const text = build(true);
  return {
    subject: `${ALERT_SUBJECT}${visitor ? " (public demo)" : ""}: stopped, ${rows.length === 1 ? rows[0]!.what.split(":")[0]! : `${n} attempts`}`,
    // The words are cleaned when they are stored. If a number still slips through, the alert goes out without them.
    text: piiProblem([text]) ? build(false) : text,
  };
}

/** Send what is waiting for the current shop's owner. `io` is only for tests. Never throws. */
export async function deliverAlerts(db: Db, visitor: boolean, now = new Date(), io?: Integrations): Promise<Delivery> {
  const mine = and(eq(alerts.workspace, tenantId()), eq(alerts.visitor, visitor));
  const free = and(mine, isNull(alerts.emailedAt), or(isNull(alerts.claimedAt), lt(alerts.claimedAt, new Date(now.getTime() - RETRY_MS))), gt(alerts.at, new Date(now.getTime() - GIVE_UP_MS)));
  let ids: string[] = [];
  try {
    const waiting = await db.select({ id: alerts.id, rule: alerts.rule }).from(alerts).where(free).orderBy(asc(alerts.at)).limit(500);
    if (!waiting.length) return { state: "nothing" };
    const to = currentShop().email;
    if (!to) return { state: "no_address" };

    const sent = await db.select({ at: alerts.emailedAt, rule: alerts.rule }).from(alerts).where(and(mine, isNotNull(alerts.emailedAt), gt(alerts.emailedAt, new Date(now.getTime() - HOUR_MS)))).orderBy(desc(alerts.emailedAt));
    if (new Set(sent.map((s) => s.at!.getTime())).size >= MAX_PER_HOUR) {
      const until = new Date(sent[0]!.at!.getTime() + GROUP_MS);
      const told = new Set(sent.map((s) => s.rule));
      if (now < until && (visitor || waiting.every((w) => told.has(w.rule)))) return { state: "waiting", until };
    }

    // Taken in one step, so two workers never send the same alert.
    const rows = await db.update(alerts).set({ claimedAt: now }).where(and(free, inArray(alerts.id, waiting.map((w) => w.id)))).returning();
    if (!rows.length) return { state: "nothing" };
    ids = rows.map((r) => r.id);
    rows.sort((a, b) => a.at.getTime() - b.at.getTime());
    const mail = alertEmail(rows, currentShop().name, visitor);
    const r = await whileTellingOwner(() => (io ?? getIntegrations()).gmail.sendEmail({ to, ...mail }));
    if (!r.ok) {
      console.warn(`[alert] ${rows.length} not emailed, trying again in 5 minutes: ${r.error.kind} ${r.error.message}`);
      return { state: "failed", problem: r.error.kind };
    }
    await db.update(alerts).set({ emailedAt: now }).where(inArray(alerts.id, ids));
    return { state: "sent", ids };
  } catch (e) {
    console.error("[alert] sending failed", e);
    return { state: "failed", problem: "unknown" };
  }
}

/** For every shop, on every round of the job worker. It also runs for a shop whose emergency stop is on. */
export async function sendWaitingAlerts(db: Db, now: Date, io?: Integrations): Promise<void> {
  const groups = await db.selectDistinct({ shop: alerts.workspace, visitor: alerts.visitor }).from(alerts).where(and(isNull(alerts.emailedAt), gt(alerts.at, new Date(now.getTime() - GIVE_UP_MS))));
  for (const g of groups) await asTenant(g.shop, () => deliverAlerts(db, g.visitor, now, io), db).catch((e: unknown) => console.error(`[alert] ${g.shop}`, e));
}

/** For Settings: where alerts go and whether any are waiting. */
export async function alertStatus(db: Db): Promise<{ email: string | null; waiting: number; lastAt: string | null }> {
  const mine = eq(alerts.workspace, tenantId());
  const waiting = await db.select({ id: alerts.id }).from(alerts).where(and(mine, isNull(alerts.emailedAt))).limit(500);
  const [last] = await db.select({ at: alerts.emailedAt }).from(alerts).where(and(mine, isNotNull(alerts.emailedAt))).orderBy(desc(alerts.emailedAt)).limit(1);
  return { email: currentShop().email, waiting: waiting.length, lastAt: last?.at?.toISOString() ?? null };
}
