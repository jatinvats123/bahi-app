import "server-only";
import { APP_NAME } from "../brand";
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { keyedHash } from "../auth/secret";
import type { Db } from "../db/client";
import { approvalLinks } from "../db/schema";
import { raiseAlert } from "../guardrails/alerts";
import { getApprovalStore, type ApprovalRecord, type ApprovalStore, type DecideResult } from "../guardrails/approvals";
import { currentTrigger } from "../guardrails/trigger";
import { tenantId } from "../tenant";

/**
 * One-time links to an approval, sent to the owner on WhatsApp. The link alone decides nothing: the
 * page asks for the owner's sign-in, and opening it changes nothing (WhatsApp opens links for previews).
 */

export const LINK_TOKEN_RE = /^[\w-]{32}$/;
export interface Person {
  name: string;
  role: "owner" | "staff";
}
export type Decided = DecideResult | { ok: false; reason: "owner_only" | "elsewhere" | "used" | "bad_link"; record?: ApprovalRecord };

const ownerOnly = (who: Person) => raiseAlert({ what: "Approve a bill from a staff login", rule: "bahi-owner-only", by: "bahi", reason: "Only the owner's login can approve money.", ...(currentTrigger() ? {} : { source: "A signed-in person", input: who.name }) });

/** The only way an approval is decided by a person. Staff are refused before anything is looked up. */
export async function decideApproval(id: string, decision: "approved" | "denied", who: Person, store: ApprovalStore = getApprovalStore()): Promise<Decided> {
  if (who.role !== "owner") {
    await ownerOnly(who);
    return { ok: false, reason: "owner_only" };
  }
  // APPROVAL_MODE=native: only Swytchcode's own approver can release the call.
  if ((await store.peek(id))?.via === "swytchcode") return { ok: false, reason: "elsewhere" };
  return store.decide(id, decision, who.name);
}

/** The link lives as long as the approval. */
export async function createApprovalLink(db: Db, record: ApprovalRecord): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await db.insert(approvalLinks).values({ tokenHash: keyedHash(token), workspace: tenantId(), approvalId: record.id, expiresAt: new Date(record.expiresAt) });
  return token;
}

const mine = (token: string) => and(eq(approvalLinks.tokenHash, keyedHash(token)), eq(approvalLinks.workspace, tenantId()));

/** What the page shows. Another shop's link is unknown here. */
export async function readApprovalLink(db: Db, token: string, store: ApprovalStore = getApprovalStore()): Promise<{ state: "open" | "used" | "expired"; record: ApprovalRecord } | null> {
  const [link] = LINK_TOKEN_RE.test(token) ? await db.select().from(approvalLinks).where(mine(token)) : [];
  const record = link ? await store.get(link.approvalId) : null;
  if (!link || !record) return null;
  return { state: link.usedAt || record.status === "approved" || record.status === "denied" ? "used" : link.expiresAt <= new Date() || record.status === "expired" ? "expired" : "open", record };
}

/** Decide through a link: it is used up in one step, so a second press or a forwarded link finds it gone. */
export async function decideByLink(db: Db, token: string, decision: "approved" | "denied", who: Person, store: ApprovalStore = getApprovalStore()): Promise<Decided> {
  if (who.role !== "owner") {
    await ownerOnly(who);
    return { ok: false, reason: "owner_only" };
  }
  if (!LINK_TOKEN_RE.test(token)) return { ok: false, reason: "bad_link" };
  const [link] = await db.update(approvalLinks).set({ usedAt: new Date() }).where(and(mine(token), isNull(approvalLinks.usedAt), gt(approvalLinks.expiresAt, new Date()))).returning();
  if (!link) {
    const [old] = await db.select().from(approvalLinks).where(mine(token));
    // Used, or made up: either way somebody tried to approve with a link that is not theirs to use.
    if (!old || old.usedAt) await raiseAlert({ what: `${decision === "approved" ? "Approve" : "Decline"} a bill with ${old ? "an approval link that was already used" : `an approval link ${APP_NAME} never made`}`, rule: "bahi-link-works-once", by: "bahi", reason: "An approval link works once.", ...(currentTrigger() ? {} : { source: "A signed-in person", input: who.name }) });
    return { ok: false, reason: old ? (old.usedAt ? "used" : "expired") : "bad_link" };
  }
  try {
    return await decideApproval(link.approvalId, decision, who, store);
  } catch (e) {
    await db.update(approvalLinks).set({ usedAt: null }).where(mine(token));
    throw e;
  }
}

/** Why a decision did not count, in the owner's words. */
export const DECIDE_PROBLEM: Record<Exclude<Decided, { ok: true }>["reason"], string> = {
  not_found: "Yeh approval nahi mila.",
  already_decided: "Is par faisla pehle hi ho chuka hai.",
  expired: "Approval ka samay khatam ho chuka hai.",
  owner_only: "Ye sirf owner kar sakte hain.",
  elsewhere: "Ye approval Slack mein hoga, yahan nahi.",
  used: "Ye link ek baar use ho chuka hai.",
  bad_link: "Ye link sahi nahi hai.",
};
