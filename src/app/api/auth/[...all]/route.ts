import { getAuth } from "@/lib/auth/auth";
import { getEnv } from "@/lib/env";

export const runtime = "nodejs";

/** Better Auth's own routes: sign up, sign in, sign out, session. */
async function handle(request: Request): Promise<Response> {
  if (getEnv().DEMO_PUBLIC) return Response.json({ error: "Public demo mein account nahi bante." }, { status: 403 });
  return (await getAuth()).handler(request);
}

export { handle as GET, handle as POST };
