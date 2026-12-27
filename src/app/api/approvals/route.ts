import { shopRoute } from "@/lib/auth/session";
import { getApprovalStore } from "@/lib/guardrails/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/approvals -> pending approvals first, then the 20 most recent decisions. */
export const GET = shopRoute(async () => {
  const all = await getApprovalStore().list();
  const pending = all.filter((a) => a.status === "pending");
  const recent = all.filter((a) => a.status !== "pending").slice(0, 20);
  return Response.json({ pending, recent });
});
