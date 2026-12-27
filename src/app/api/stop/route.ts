import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { runJobsSoon } from "@/lib/jobs";
import { ownerWrite } from "@/lib/owner-api";
import { setStopped } from "@/lib/store/settings";

export const runtime = "nodejs";

const Body = z.object({ stopped: z.boolean(), workspace: z.enum(["owner", "guest"]).default("owner") });

/** POST /api/stop { stopped } -> the emergency stop. Takes effect on the very next external call. */
export async function POST(request: Request) {
  return ownerWrite(request, Body, async ({ stopped, workspace }) => {
    await setStopped(await getDb(), workspace, stopped, "Owner (Bahi dashboard)");
    if (!stopped) runJobsSoon();
    return { ok: true, message: stopped ? "Sab ruk gaya. Koi message ya paisa nahi hilega." : "Bahi phir se chalu hai." };
  });
}
