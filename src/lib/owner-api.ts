import "server-only";
import { z } from "zod";
import { getEnv } from "./env";

/** Shared by the owner's write routes: parse the body, refuse in the public demo, never leak an error. */
export async function ownerWrite<S extends z.ZodType>(request: Request, schema: S, run: (body: z.infer<S>) => Promise<{ ok: boolean; message: string }>): Promise<Response> {
  if (getEnv().DEMO_PUBLIC) return Response.json({ error: "Public demo mein ye band hai." }, { status: 403 });
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Kuch jaankari sahi nahi hai." }, { status: 400 });
  try {
    const r = await run(body.data);
    return r.ok ? Response.json({ message: r.message }) : Response.json({ error: r.message }, { status: 409 });
  } catch (e) {
    console.error("[owner-api] failed", e);
    return Response.json({ error: "Nahi ho paya. Dobara koshish karein." }, { status: 500 });
  }
}
