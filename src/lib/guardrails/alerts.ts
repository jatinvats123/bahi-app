import "server-only";
import { APP_NAME } from "../brand";
import { randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { suspiciousSignals } from "../agent/untrusted";
import { alerts } from "../db/schema";
import type { ExecError } from "../swytch/errors";
import { TOOLS } from "../swytch/tools";
import { FIRST_SHOP, GUEST_SHOP, tenantDb, tenantId } from "../tenant";
import { redactPii } from "./pii";
import { isApprovalGate, POLICY_IDS } from "./policies";
import { currentTrigger, isTellingOwner, noteAlert } from "./trigger";

/**
 * Every stopped or suspicious attempt is written down here first and emailed to the owner afterwards
 * (alert-mail.ts). Code writes it, right where the attempt is stopped, so the assistant can neither
 * skip it nor be talked out of it.
 */

/** From here on, more of the same in one hour are counted on the last row instead of filling the table. */
const ROWS_PER_RULE_HOUR = 60;
const MAX_INPUT = 500;

export interface AlertInput {
  /** What was tried, in plain English. */
  what: string;
  rule: string;
  by: "swytchcode" | "bahi";
  exitCode?: number | null;
  /** Why it was stopped. */
  reason: string;
  /** Default: the words that started this work (trigger.ts). */
  source?: string;
  input?: string;
  /** Set when the same thing may be looked at twice (an email, a reply): it is told once. */
  key?: string;
}

/**
 * The attacker's words, safe to put in the owner's inbox: no card, PAN or Aadhaar number, no hidden
 * characters, and no link or address that a mail app would make clickable.
 */
export function safeQuote(text: string): string {
  const clean = redactPii(text)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ")
    .replace(/\bhttps?:\/\//gi, "hxxp://")
    .replace(/([\w-])\.(?=[a-z]{2,}\b)/gi, "$1[.]")
    .trim();
  return clean.length > MAX_INPUT ? `${clean.slice(0, MAX_INPUT)} [cut]` : clean;
}

/** Visitors of the public pages attack a demo shop. The person who runs this install hears about it, apart from their own shop's alerts. */
const isDemo = (shop: string) => shop === GUEST_SHOP || shop.startsWith("demo_");

/** Write one attempt down. Never throws: a full disk must not turn a "no" into a crash. Returns the alert's id. */
export async function raiseAlert(a: AlertInput): Promise<string | null> {
  if (isTellingOwner()) return null;
  try {
    const db = tenantDb();
    const trigger = currentTrigger();
    const visitor = isDemo(tenantId());
    const workspace = visitor ? FIRST_SHOP : tenantId();
    const same = and(eq(alerts.workspace, workspace), eq(alerts.visitor, visitor), eq(alerts.rule, a.rule));
    const [recent] = await db.select({ n: count() }).from(alerts).where(and(same, gt(alerts.at, sql`now() - interval '1 hour'`)));
    if (Number(recent?.n ?? 0) >= ROWS_PER_RULE_HOUR) {
      const [last] = await db.select({ id: alerts.id }).from(alerts).where(and(same, isNull(alerts.emailedAt), isNull(alerts.claimedAt))).orderBy(desc(alerts.at)).limit(1);
      if (last) {
        await db.update(alerts).set({ times: sql`${alerts.times} + 1` }).where(eq(alerts.id, last.id));
        noteAlert(last.id);
        return last.id;
      }
    }
    const id = a.key ? `alert:${workspace}:${a.key}` : `alert_${randomBytes(9).toString("hex")}`;
    const text = a.input ?? trigger?.text ?? "";
    await db
      .insert(alerts)
      .values({ id, workspace, visitor, what: safeQuote(a.what).slice(0, 200), rule: a.rule, by: a.by, exitCode: a.exitCode ?? null, reason: safeQuote(a.reason), source: a.source ?? trigger?.source ?? `${APP_NAME}'s own background work`, input: safeQuote(text) })
      .onConflictDoNothing();
    noteAlert(id);
    return id;
  } catch (e) {
    console.error(`[alert] could not be written: ${a.rule}`, e);
    return null;
  }
}

/** What a call would have done, in the words of the email. */
const TRIED: Record<string, string> = {
  [TOOLS.razorpayCreateLink.id]: "Make a payment link",
  [TOOLS.razorpayCancelLink.id]: "Cancel a payment link",
  [TOOLS.razorpayRefund.id]: "Refund a payment",
  [TOOLS.paypalCreateInvoice.id]: "Create a PayPal invoice",
  [TOOLS.paypalSendInvoice.id]: "Send a PayPal invoice",
  [TOOLS.paypalRefundCapture.id]: "Refund a PayPal payment",
  [TOOLS.gmailSend.id]: "Send an email",
  [TOOLS.slackPost.id]: "Post in Slack",
  [TOOLS.whatsappSend.id]: "Send a WhatsApp message",
  [TOOLS.telegramSend.id]: "Send a Telegram message",
};

/** Called for every external call that a rule stopped (live runtime, mock twin, Bahi's own checks). */
export async function alertStoppedCall(tool: string, error: ExecError, summary = ""): Promise<void> {
  if (!error.policyId || error.policyId === "bahi-public-demo" || (error.kind !== "policy_blocked" && error.kind !== "approval_required")) return;
  const trigger = currentTrigger();
  if (isApprovalGate(error.policyId) && error.policyId !== POLICY_IDS.linkSplit) {
    // A large bill that waits for a yes is ordinary work, and the owner is asked about it anyway. It is an
    // alert when someone else's words tried to push it through.
    if (!trigger || trigger.fromOwner || !suspiciousSignals("", trigger.text).length) return;
  }
  const own = error.policyId.startsWith("bahi-");
  await raiseAlert({ what: `${TRIED[tool] ?? tool}${summary ? `: ${summary}` : ""}`, rule: error.policyId, by: own ? "bahi" : "swytchcode", exitCode: own ? null : (error.exitCode ?? null), reason: error.message.replace(/ \(mock\)$/, "") });
}
