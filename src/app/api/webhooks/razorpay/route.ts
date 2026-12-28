import { getEnv } from "@/lib/env";
import { firstShopOrGuest, razorpayWebhook } from "@/lib/razorpay-webhook";
import { FIRST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";

/** POST /api/webhooks/razorpay: the first shop and the visitor demo (RAZORPAY_WEBHOOK_SECRET). */
export function POST(request: Request) {
  return razorpayWebhook(request, getEnv().RAZORPAY_WEBHOOK_SECRET ?? null, firstShopOrGuest, FIRST_SHOP);
}
