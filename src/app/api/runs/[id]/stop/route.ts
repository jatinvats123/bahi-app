import { shopRoute } from "@/lib/auth/session";
import { getRunBus } from "@/lib/store/run-bus";

export const runtime = "nodejs";

/** POST /api/runs/:id/stop -> the owner pressed Roko. A waiting approval expires with the run. */
export const POST = shopRoute<{ params: Promise<{ id: string }> }>(async (_request, ctx) => {
  const { id } = await ctx.params;
  const stopped = getRunBus().stop(id);
  return Response.json({ stopped }, { status: stopped ? 200 : 404 });
});
