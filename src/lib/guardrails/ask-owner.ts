import "server-only";
import type { Db } from "../db/client";
import { getEnv } from "../env";
import { formatINR, formatTimeIST } from "../format";
import type { CallCtx, Integrations } from "../integrations/types";
import { whatsappMissing } from "../integrations/twilio/live";
import { createApprovalLink } from "../store/approval-links";
import { whatsappWindowOpen } from "../collect/send";
import { forOwner } from "../i18n/owner";
import { chatOf } from "../store/chats";
import { currentShop, FIRST_SHOP, tenantId } from "../tenant";
import type { ApprovalRecord } from "./approvals";
import { POLICY_IDS } from "./policies";

/** Why this waits for the owner, in one line. */
export function approvalReason(policyId: string, limitInr: number): string {
  return policyId === POLICY_IDS.linkSplit ? `24 ghante mein is client ke link kul ${formatINR(limitInr)} se upar ja rahe hain` : `${formatINR(limitInr)} ki seema se upar hai`;
}

/**
 * Ask the owner in their chat (Telegram, else WhatsApp): who, how much, why, and a link that works once and needs their sign-in.
 * Only the first shop has a number. Returns what went wrong, or null; the approval waits on the
 * Command page either way.
 */
export async function askOwnerInChat(db: Db, io: Integrations, a: ApprovalRecord, dashboardUrl: string, ctx?: CallCtx): Promise<string | null> {
  const chatId = await chatOf(db, null);
  const env = getEnv();
  const to = env.OWNER_WHATSAPP;
  if (!chatId && (tenantId() !== FIRST_SHOP || !to || (io.mode === "live" && whatsappMissing().length))) return null;
  const sid = env.TWILIO_APPROVAL_TEMPLATE_SID;
  const open = !chatId && (await whatsappWindowOpen(db, to!));
  if (!chatId && !open && !sid) return "WhatsApp par approval nahi bheja: 24 ghante se aapka message nahi aaya. Yahin par approve karein.";
  const url = `${dashboardUrl}/approve/${await createApprovalLink(db, a)}`;
  const why = forOwner(approvalReason(a.policyId, currentShop().approvalThresholdInr));
  const text = [`Approval needed: ${a.client}, ${formatINR(a.amountInr)} (${a.description}).`, `Why: ${why}.`, `Decide here: ${url}`, `The link works until ${formatTimeIST(a.expiresAt)}, once, with your sign-in. Writing "yes" here does not approve it.`].join("\n");
  const r = chatId
    ? await io.telegram.send({ chatId, text, button: { text: "Open to decide", url } }, ctx)
    : await io.whatsapp.send({ to: to!, ...(open ? { text } : { template: { sid: sid!, variables: { "1": a.client, "2": formatINR(a.amountInr), "3": why, "4": url } } }) }, ctx);
  return r.ok ? null : `${chatId ? "Telegram" : "WhatsApp"} par approval nahi pahuncha (${r.error.message}). Yahin par approve karein.`;
}
