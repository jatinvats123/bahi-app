import "server-only";
import { formatINR } from "../../format";
import { approvalProblem, EXACT_APPROVAL_ID } from "../../guardrails/bind";
import { blockedText, liveCall } from "../live-call";
import { failure, success } from "../result";
import type { RazorpayAdapter } from "../types";
import { linkCreateBody, LinkListRawSchema, LinkRawSchema, linkRefundBody, RazorpayRefundRawSchema, toPaymentLink } from "./parse";

/** Razorpay through Swytchcode. Test or live money is decided only by the connected key (rzp_test_...). */
export function createRazorpayLive(): RazorpayAdapter {
  return {
    async createLink(input, ctx) {
      const wrong = await approvalProblem(input.approvalStamp, { referenceId: input.referenceId, clientId: input.clientId, amountInr: input.amountPaise / 100 });
      if (wrong) return failure(await blockedText("razorpayCreateLink", wrong, ctx, EXACT_APPROVAL_ID));
      const r = await liveCall("razorpayCreateLink", { body: linkCreateBody(input) }, LinkRawSchema, { ctx, summary: `${input.clientName}, ${formatINR(input.amountPaise / 100)}`, what: "Razorpay payment link" });
      return r.ok ? success(toPaymentLink(r.value), r.ms) : r;
    },
    async findLink(referenceId, ctx) {
      const r = await liveCall("razorpayFindLink", { params: { reference_id: referenceId } }, LinkListRawSchema, { ctx, summary: referenceId, what: "Razorpay link list" });
      if (!r.ok) return r;
      const hit = r.value.payment_links.find((l) => l.reference_id === referenceId && l.status !== "cancelled");
      return success(hit ? toPaymentLink(hit) : null, r.ms);
    },
    async getLink(id, ctx) {
      const r = await liveCall("razorpayGetLink", { params: { payment_link_id: id } }, LinkRawSchema, { ctx, summary: id, what: "Razorpay payment link" });
      return r.ok ? success(toPaymentLink(r.value), r.ms) : r;
    },
    async cancelLink(id, ctx) {
      const r = await liveCall("razorpayCancelLink", { params: { payment_link_id: id } }, LinkRawSchema, { ctx, summary: id, what: "Razorpay cancel link" });
      return r.ok ? success({ id }, r.ms) : r;
    },
    async refund(paymentId, input, ctx) {
      const r = await liveCall("razorpayRefund", { params: { payment_id: paymentId }, body: linkRefundBody(input) }, RazorpayRefundRawSchema, { ctx, summary: `${paymentId}, ${formatINR(input.amountPaise / 100)}`, what: "Razorpay refund" });
      return r.ok ? success({ id: r.value.id, status: r.value.status, amount: r.value.amount / 100, currency: r.value.currency }, r.ms) : r;
    },
  };
}
