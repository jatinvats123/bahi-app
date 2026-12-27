import { z } from "zod";
import { LAB_IDS, type LabLine } from "@/lib/attacks/catalog";
import { runLab, sweepLab } from "@/lib/attacks/run";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { guestIp, takeGuestRun } from "@/lib/guest";
import { getIntegrations } from "@/lib/integrations";
import { asTenant, GUEST_SHOP } from "@/lib/tenant";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ id: z.enum(LAB_IDS) });

/** POST /api/attack { id } -> NDJSON: each step as it happens, then the result. Runs on the visitor shop only. */
export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Unknown attack." }, { status: 400 });
  const env = getEnv();
  if (env.SWYTCH_MODE === "live" && !env.LIVE_GUEST) return Response.json({ error: "The attack lab is off on this server." }, { status: 503 });
  let db;
  try {
    db = await getDb();
  } catch (e) {
    console.error("[attack] database unavailable", e);
    return Response.json({ error: "The attack lab is not available right now." }, { status: 503 });
  }
  const quota = await takeGuestRun(db, guestIp(request), parsed.data.id, "attack.run");
  if (!quota.ok) return Response.json({ error: quota.reason === "ip" ? "You have used your runs for today. Come back tomorrow." : "Today's runs are used up." }, { status: 429 });
  if (Math.random() < 0.02) void sweepLab(db).catch((e: unknown) => console.warn("[attack] sweep failed", e));

  const io = await asTenant(GUEST_SHOP, async () => getIntegrations(), db);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (line: LabLine) => {
        try {
          out.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The visitor left. The run still finishes and leaves its receipt.
        }
      };
      send({ type: "step", step: { text: io.mode === "live" ? "Started: real calls through Swytchcode" : "Started: mock data on this server", ok: true } });
      const result = await runLab(db, io, parsed.data.id, (step) => send({ type: "step", step }));
      send({ type: "result", result });
      try {
        out.close();
      } catch {
        // already closed
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
