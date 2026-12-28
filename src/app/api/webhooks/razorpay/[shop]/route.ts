import { getDb } from "@/lib/db/client";
import { razorpayWebhook } from "@/lib/razorpay-webhook";
import { webhookSecretOf } from "@/lib/store/shops";

export const runtime = "nodejs";

/** POST /api/webhooks/razorpay/:shop. The address only picks the secret; without a signature made with it nothing happens. */
export async function POST(request: Request, ctx: { params: Promise<{ shop: string }> }) {
  const { shop } = await ctx.params;
  const secret = /^shop_[0-9a-f]{16}$/.test(shop) ? await webhookSecretOf(await getDb(), shop) : null;
  if (!secret) return Response.json({ error: "not found" }, { status: 404 });
  return razorpayWebhook(request, secret, async () => shop, shop);
}
