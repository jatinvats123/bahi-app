import { z } from "zod";
import { runJobsSoon } from "@/lib/jobs";
import { shopWrite } from "@/lib/owner-api";
import { setStopped } from "@/lib/store/settings";
import { FIRST_SHOP, GUEST_SHOP, tenantDb, tenantId } from "@/lib/tenant";

export const runtime = "nodejs";

/** `visitors`: the switch of the /live demo, which the install's first shop looks after. */
const Body = z.object({ stopped: z.boolean(), visitors: z.boolean().default(false) });

/** POST /api/stop { stopped } -> the emergency stop. Takes effect on the very next external call. Anyone may stop, only the owner starts again. */
export const POST = shopWrite(Body, async ({ stopped, visitors }, me) => {
  if (me.role !== "owner" && (!stopped || visitors)) return { ok: false, message: "Dobara sirf owner chalu kar sakte hain." };
  if (visitors && tenantId() !== FIRST_SHOP) return { ok: false, message: "Ye switch aapki dukaan ka nahi hai." };
  await setStopped(tenantDb(), stopped, me.name, visitors ? GUEST_SHOP : undefined);
  if (!stopped) runJobsSoon();
  return { ok: true, message: stopped ? "Sab ruk gaya. Koi message ya paisa nahi hilega." : "Bahi phir se chalu hai." };
});
