import "server-only";
import { z } from "zod";
import { shopRoute, type Member } from "./auth/session";
import { getEnv } from "./env";

type Said = { ok: boolean; message: string } & Record<string, unknown>;
type WithId = { params: Promise<{ id: string }> };

/**
 * Shared by every write route: sign-in and role, parse the body, refuse in the public demo, never
 * leak an error. Extra fields of a good result reach the browser next to `message`.
 */
export function shopWrite<S extends z.ZodType>(schema: S, run: (body: z.infer<S>, me: Member, ctx: WithId) => Promise<Said>, opts: { ownerOnly?: boolean } = {}) {
  // Routes without [id] in their path get empty params and never read them.
  return shopRoute<{ params: Promise<object> }>(async (request, ctx, me) => {
    if (getEnv().DEMO_PUBLIC) return Response.json({ error: "Public demo mein ye band hai." }, { status: 403 });
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ error: "Kuch jaankari sahi nahi hai.", fields: z.flattenError(body.error).fieldErrors }, { status: 400 });
    try {
      const { ok, message, ...rest } = await run(body.data, me, ctx as WithId);
      return ok ? Response.json({ message, ...rest }) : Response.json({ error: message, ...rest }, { status: 409 });
    } catch (e) {
      console.error("[api] write failed", e);
      return Response.json({ error: "Nahi ho paya. Dobara koshish karein." }, { status: 500 });
    }
  }, opts);
}
