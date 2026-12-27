import { shopRoute } from "@/lib/auth/session";
import { reseedFixtures } from "@/lib/db/seed";
import { getEnv } from "@/lib/env";
import { resetMockWorld } from "@/lib/integrations/mock/world";
import { FIRST_SHOP, tenantDb, tenantId } from "@/lib/tenant";

export const runtime = "nodejs";

/**
 * POST /api/demo/reset -> reseed the mock world (ledger, inbox, invoices) from fixtures/.
 * Mock mode only: live sandbox data is real history (Razorpay, PayPal, Notion) and is never wiped from here.
 * Disabled in the public demo (an admin action).
 */
export const POST = shopRoute(async () => {
  if (getEnv().DEMO_PUBLIC) {
    return Response.json({ error: "Public demo mein reset band hai. Yahan sab recorded hai, mock data badalta nahi." }, { status: 403 });
  }
  if (getEnv().SWYTCH_MODE !== "mock") {
    return Response.json({ error: "Live sandbox ka data yahan se reset nahi hota. Mock mode mein hi reset hota hai." }, { status: 409 });
  }
  if (tenantId() !== FIRST_SHOP) return Response.json({ error: "Sirf sample shop reset hoti hai." }, { status: 409 });
  resetMockWorld();
  await reseedFixtures(tenantDb());
  return Response.json({ ok: true, message: "Mock data fixtures se dobara bhar diya." });
});
