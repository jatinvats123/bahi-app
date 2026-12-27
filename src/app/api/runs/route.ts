import { z } from "zod";
import { newRunId, runAgent } from "@/lib/agent/orchestrator";
import { shopRoute } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { clientIp, getRunLimiter, PUBLIC_RUN_LIMIT } from "@/lib/rate-limit";
import { playRecording } from "@/lib/replay/player";
import { loadRecording } from "@/lib/replay/store";
import { matchScenario, SCENARIO_IDS } from "@/lib/scenarios";
import { foldRunEvents } from "@/lib/run-reducer";
import { listRuns } from "@/lib/store/runs";
import { streamRun } from "@/lib/stream-run";
import { currentShop } from "@/lib/tenant";

export const runtime = "nodejs";
// Vercel: the longest recording plays in about 37 s, and 60 s is allowed on every plan.
export const maxDuration = 60;

/**
 * POST /api/runs { text, source } -> NDJSON stream of RunEvents (one JSON object per line).
 * The run keeps going if the browser disconnects (it may be waiting for an approval); the
 * page reattaches with GET /api/runs/:id?tail=1. Stop is explicit: POST /api/runs/:id/stop.
 * Every event is also saved to the runs table for /activity replay.
 * AGENT_MODE=replay: the command is matched to a recorded live run (fixtures/runs/) and that
 * recording streams instead, labelled as recorded (run_started.replay). Not saved to history.
 * DEMO_PUBLIC=1 always replays (see lockForPublicDemo) and limits each IP to PUBLIC_RUN_LIMIT.
 *
 * GET /api/runs -> run history summaries, newest first.
 */

const BodySchema = z.object({
  text: z.string().trim().min(1, "Kuch likho ya bolo").max(1000, "Hukum 1000 akshar se chhota rakho"),
  source: z.enum(["text", "voice"]).default("text"),
  /** Demo controls: pick the recording explicitly (replay mode only; ignored when the agent runs live). */
  scenario: z.enum(SCENARIO_IDS).optional(),
});

export const POST = shopRoute(async (request, _ctx, me) => {
  const env = getEnv();
  if (env.DEMO_PUBLIC) {
    const limited = getRunLimiter().hit(clientIp(request));
    if (!limited.ok) {
      return Response.json(
        { error: `Public demo mein ek minute mein ${PUBLIC_RUN_LIMIT.limit} run tak chalte hain. ${limited.retryAfterSec} second baad dobara bhejo.` },
        { status: 429, headers: { "retry-after": String(limited.retryAfterSec) } },
      );
    }
  }

  let body: z.infer<typeof BodySchema>;
  try {
    const parsed = BodySchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Galat request" }, { status: 400 });
    body = parsed.data;
  } catch {
    return Response.json({ error: "Request JSON nahi hai" }, { status: 400 });
  }

  if (env.AGENT_MODE === "replay" || env.DEMO_PUBLIC) {
    // Recorded runs are not saved to history: Activity stays a record of real runs only.
    const scenario = body.scenario ?? matchScenario(body.text, currentShop().approvalThresholdInr);
    if (!scenario) {
      return Response.json(
        { error: "Recorded mode mein sirf demo hukum chalte hain (invoice, inbox, late payments, refund, aaj ka hisaab). Neeche diye examples mein se chuno." },
        { status: 422 },
      );
    }
    const recording = await loadRecording(scenario).catch((e: unknown) => {
      console.error("[runs] recording unreadable", e);
      return null;
    });
    if (!recording) return Response.json({ error: `${scenario} ki recording nahi mili. npm run record:replays chalao.` }, { status: 503 });
    const runId = newRunId().replace(/^run_/, "rpl_");
    return streamRun(runId, (onEvent, signal) => playRecording(recording, { runId, source: body.source, signal, onEvent, timing: { speed: env.REPLAY_SPEED } }), false);
  }

  const runId = newRunId();
  return streamRun(runId, (onEvent, signal) => runAgent({ text: body.text, source: body.source, by: me.role }, { runId, signal, onEvent }), true);
});

export const GET = shopRoute(async () => {
  const runs = await listRuns();
  return Response.json({
    runs: runs.map((r) => {
      const view = foldRunEvents(r.events);
      return {
        runId: r.runId,
        command: r.command,
        inputMode: r.inputMode,
        mode: r.mode,
        status: r.status,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        toolCalls: r.events.filter((e) => e.type === "tool_call").length,
        stamp: view.stamp,
        final: view.final,
      };
    }),
  });
});
