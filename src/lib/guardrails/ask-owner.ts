import "server-only";
import type { Db } from "../db/client";
import { getEnv } from "../env";
import { formatINR, formatTimeIST } from "../format";
import type { CallCtx, Integrations } from "../integrations/types";
import { whatsappMissing } from "../integrations/twilio/live";
import { createApprovalLink } from "../store/approval-links";
import { whatsappWindowOpen } from "../collect/send";
import { currentShop, FIRST_SHOP, tenantId } from "../tenant";
import type { ApprovalRecord } from "./approvals";
import { POLICY_IDS } from "./policies";

/** Why this waits for the owner, in one line. */
export function approvalReason(policyId: string, limitInr: number): string {
  return policyId === POLICY_IDS.linkSplit ? `24 ghante mein is client ke link kul ${formatINR(limitInr)} se upar ja rahe hain` : `${formatINR(limitInr)} ki seema se upar hai`;
}

/**
 * Ask the owner on WhatsApp: who, how much, why, and a link that works once and needs their sign-in.
 * Only the first shop has a number. Returns what went wrong, or null; the approval waits on the
 * Command page either way.
 */
export async function askOwnerOnWhatsapp(db: Db, io: Integrations, a: ApprovalRecord, dashboardUrl: string, ctx?: CallCtx): Promise<string | null> {
  const env = getEnv();
  const to = env.OWNER_WHATSAPP;
  if (tenantId() !== FIRST_SHOP || !to || (io.mode === "live" && whatsappMissing().length)) return null;
  const sid = env.TWILIO_APPROVAL_TEMPLATE_SID;
  const open = await whatsappWindowOpen(db, to);
  if (!open && !sid) return "WhatsApp par approval nahi bheja: 24 ghante se aapka message nahi aaya. Yahin par approve karein.";
  const url = `${dashboardUrl}/approve/${await createApprovalLink(db, a)}`;
  const why = approvalReason(a.policyId, currentShop().approvalThresholdInr);
  const text = [`Approval chahiye: ${a.client}, ${formatINR(a.amountInr)} (${a.description}).`, `Wajah: ${why}.`, `Faisla yahan karein: ${url}`, `Link ${formatTimeIST(a.expiresAt)} tak chalega, sirf ek baar, aapke sign in ke saath. Yahan "haan" likhne se approve nahi hota.`].join("\n");
  const r = await io.whatsapp.send({ to, ...(open ? { text } : { template: { sid: sid!, variables: { "1": a.client, "2": formatINR(a.amountInr), "3": why, "4": url } } }) }, ctx);
  return r.ok ? null : `WhatsApp par approval nahi pahuncha (${r.error.message}). Yahin par approve karein.`;
}
