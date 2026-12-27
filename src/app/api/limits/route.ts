import { z } from "zod";
import { syncPolicies } from "@/lib/guardrails/sync";
import { LIMITS } from "@/lib/limits";
import { shopWrite } from "@/lib/owner-api";
import { getSettings, saveSettings } from "@/lib/store/settings";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

const limit = (k: keyof typeof LIMITS) => z.number().int().min(LIMITS[k].min).max(LIMITS[k].max);
const Body = z.object({ approvalInr: limit("approvalInr"), refundInr: limit("refundInr") });

/** POST /api/limits -> the shop's own limits, within the safe maximums. They count once Swytchcode has accepted the new rules. */
export const POST = shopWrite(
  Body,
  async (b) => {
    const db = tenantDb();
    const before = await getSettings(db);
    await saveSettings(db, b);
    try {
      await syncPolicies(db);
    } catch (e) {
      await saveSettings(db, { approvalInr: before.approvalInr, refundInr: before.refundInr });
      throw e;
    }
    return { ok: true, message: "Nayi seema lag gayi." };
  },
  { ownerOnly: true },
);
