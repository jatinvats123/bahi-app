import "server-only";
import { getEnv } from "../env";
import { invoiceCreateBody } from "../integrations/paypal/body";
import { linkCreateBody } from "../integrations/razorpay/parse";
import type { CreateInvoiceInput, CreateLinkInput } from "../integrations/types";
import { explainTool, swytchcodeText } from "../swytch/runtime";
import { TOOLS } from "../swytch/tools";
import { currentShop, tenantId } from "../tenant";

/** Live-only helpers for the approval desk (Swytchcode CLI reads, no provider calls). */

/**
 * `swy exec --explain` on the stamped call: what Swytchcode will run once the owner approves.
 * Policies still apply to explain, and nothing is sent.
 */
export async function explainLive(call: { link?: CreateLinkInput; invoice?: CreateInvoiceInput }): Promise<string | null> {
  const env = getEnv();
  const r = call.link
    ? await explainTool(TOOLS.razorpayCreateLink.id, { body: linkCreateBody(call.link) })
    : call.invoice
      ? await explainTool(TOOLS.paypalCreateInvoice.id, {
          body: invoiceCreateBody(call.invoice, { cfg: { currency: env.PAYPAL_CURRENCY, inrPerUsd: env.DEMO_INR_PER_USD }, businessName: currentShop().name, merchantEmail: env.PAYPAL_MERCHANT_EMAIL }),
          headers: { Prefer: "return=representation" },
        })
      : { ok: false };
  if (!r.ok || !("endpoint" in r) || !r.endpoint) return null;
  return `When approved, Swytchcode will make this call: ${r.endpoint}. This was only a check; no network call was made.`;
}

/** Status of a Swytchcode HITL request from `swy audit policy --json` (APPROVAL_MODE=native). */
export async function swytchcodeHitlStatus(requestId: string): Promise<"hitl" | "approved" | "rejected" | "expired" | "failed" | null> {
  const r = await swytchcodeText(["audit", "policy", "--tenant", tenantId(), "--json", "-n", "100"]);
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.includes(requestId)) continue;
    try {
      const e = JSON.parse(line) as { id?: string; status?: string };
      if (e.id === requestId && (e.status === "hitl" || e.status === "approved" || e.status === "rejected" || e.status === "expired" || e.status === "failed")) return e.status;
    } catch {
      // not JSON
    }
  }
  return null;
}
