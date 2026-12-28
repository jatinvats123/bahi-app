import { z } from "zod";
import { newRunId } from "@/lib/agent/orchestrator";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { GUEST_ACTIONS, GUEST_AMOUNTS, guestIp, newVisitorId, RECORDED_FOR, runGuest, takeGuestRun } from "@/lib/guest";
import { readVisitor, VISITOR_COOKIE } from "@/lib/guest-visitor";
import { getIntegrations } from "@/lib/integrations";
import { getRunLimiter } from "@/lib/rate-limit";
import { playRecording } from "@/lib/replay/player";
import { loadRecording } from "@/lib/replay/store";
import { streamRun } from "@/lib/stream-run";
import { asTenant, GUEST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";
export const maxDuration = 60;

const BodySchema = z.object({
  action: z.enum(GUEST_ACTIONS),
  amountInr: z.union(GUEST_AMOUNTS.map((a) => z.literal(a)) as unknown as [z.ZodLiteral<100>, z.ZodLiteral<500>, z.ZodLiteral<2000>]).default(500),
  /** Only the page asks for this, after a live run failed. Always labelled RECORDED. */
  recorded: z.boolean().default(false),
});

/** POST /api/guest/runs -> NDJSON run events. Live unless LIVE_GUEST is off (503) or `recorded` is asked for. */
export async function POST(request: Request) {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Unknown demo action." }, { status: 400 });
  const { action, amountInr, recorded } = parsed.data;
  const env = getEnv();
  const ip = guestIp(request);

  if (recorded) {
    if (!getRunLimiter().hit(ip).ok) return Response.json({ error: "Too many runs. Wait a minute." }, { status: 429 });
    const recording = await loadRecording(RECORDED_FOR[action]).catch(() => null);
    if (!recording) return Response.json({ error: "The recording is missing." }, { status: 503 });
    const runId = newRunId().replace(/^run_/, "rpl_");
    return asTenant(GUEST_SHOP, async () => streamRun(runId, (onEvent, signal) => playRecording(recording, { runId, source: "text", signal, onEvent, timing: { speed: env.REPLAY_SPEED } }), false));
  }

  if (!env.LIVE_GUEST) return Response.json({ error: "Live test is off here.", useRecorded: true }, { status: 503 });
  let db;
  try {
    db = await getDb();
  } catch (e) {
    console.error("[guest] database unavailable", e);
    return Response.json({ error: "Live test is not available right now.", useRecorded: true }, { status: 503 });
  }
  // The trick makes no link, so it does not use up the few that do.
  const quota = await takeGuestRun(db, ip, action, action === "trick" ? "attack.run" : "guest.run");
  if (!quota.ok) {
    const error = quota.reason === "ip" ? `You have used your ${env.GUEST_RUNS_PER_IP} live runs for today.` : "Today's live runs are used up.";
    return Response.json({ error, limit: true }, { status: 429 });
  }
  const visitor = (await readVisitor()) ?? newVisitorId();
  const runId = newRunId();
  const res = await asTenant(GUEST_SHOP, async () => streamRun(runId, (onEvent) => runGuest(action, amountInr, { runId, visitor, db, io: getIntegrations(), onEvent }), false), db);
  const secure = env.BAHI_PUBLIC_URL.startsWith("https:") ? "; Secure" : "";
  res.headers.append("set-cookie", `${VISITOR_COOKIE}=${visitor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`);
  return res;
}
