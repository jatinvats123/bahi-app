import { z } from "zod";
import { getSignedIn } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { joinShop } from "@/lib/store/shops";

export const runtime = "nodejs";

const SAID = { bad_invite: "This link is too old or was already used. Ask the owner for a new one.", already_member: "You already belong to a shop." };

/** POST /api/join { invite } -> a signed-in person joins a shop as staff. */
export async function POST(request: Request): Promise<Response> {
  const who = await getSignedIn();
  const body = z.object({ invite: z.string().min(10).max(100) }).safeParse(await request.json().catch(() => null));
  if (!who) return Response.json({ error: "Pehle sign in karein." }, { status: 401 });
  if (!body.success || who.userId === "demo") return Response.json({ error: SAID.bad_invite }, { status: 400 });
  const r = await joinShop(await getDb(), who.userId, body.data.invite);
  return r === "joined" ? Response.json({ message: "Aap jud gaye." }) : Response.json({ error: SAID[r] }, { status: 409 });
}
