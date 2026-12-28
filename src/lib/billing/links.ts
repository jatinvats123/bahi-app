import type { ExecError } from "../swytch/errors";
import type { CallCtx, CreateLinkInput, PaymentLink, RazorpayAdapter } from "../integrations/types";

/**
 * Create a payment link at most once. When the reply is lost (timeout, network, 5xx) the link may
 * or may not exist, so Bahi looks it up by referenceId and never blindly creates again.
 */

export type LinkResult =
  | { state: "ready"; link: PaymentLink }
  /** Held for a person: Swytchcode exit 7, or the desk's approval-stamp policy. Not a failure. */
  | { state: "waiting"; error: ExecError }
  /** Still not known after looking it up. A job looks again later; do not create now. */
  | { state: "unknown"; error: ExecError }
  | { state: "failed"; error: ExecError };

/** A Razorpay test account may make 30 links in all, cancelled ones included. Waiting does not help. */
export function isTestLimit(e: Pick<ExecError, "message">): boolean {
  return /test mode limit of \d+ reached/i.test(e.message);
}

/** The request may have reached Razorpay even though we have no answer. */
export function replyLost(e: ExecError): boolean {
  if (isTestLimit(e)) return false;
  if (e.kind === "timeout" || e.kind === "network") return true;
  // 429: not taken. It cannot be made again at once (the repeat rule counts it), so it takes the same way: look, then queue.
  if ((e.httpStatus ?? 0) >= 500 || e.httpStatus === 429) return true;
  return /reference_id.*(exist|taken|unique)/i.test(e.message);
}

export async function ensureLink(rzp: RazorpayAdapter, input: CreateLinkInput, ctx: CallCtx = {}, opts: { mayExist?: boolean; waitsMs?: number[] } = {}): Promise<LinkResult> {
  if (opts.mayExist) {
    const found = await rzp.findLink(input.referenceId, { onEvent: ctx.onEvent });
    if (!found.ok) return { state: "unknown", error: found.error };
    if (found.value) return { state: "ready", link: found.value };
  }
  const made = await rzp.createLink(input, ctx);
  if (made.ok) return { state: "ready", link: made.value };
  if (made.error.kind === "approval_required") return { state: "waiting", error: made.error };
  if (!replyLost(made.error)) return { state: "failed", error: made.error };

  for (const wait of opts.waitsMs ?? [0, 2_000, 4_000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const found = await rzp.findLink(input.referenceId, { onEvent: ctx.onEvent });
    if (found.ok && found.value) return { state: "ready", link: found.value };
  }
  return { state: "unknown", error: made.error };
}
