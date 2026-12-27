import { shopRoute } from "@/lib/auth/session";
import { buildHealthReport, type HealthReport } from "@/lib/health";
import { getIntegrations } from "@/lib/integrations";
import { tenantId } from "@/lib/tenant";

export const runtime = "nodejs";

/**
 * GET /api/health: per-integration status (ok, degraded, down), latency and a human
 * hint, from one cheap read per integration through Swytchcode. Results are reused
 * for 20 s so the Settings page cannot hammer five providers; ?fresh=1 skips that.
 */

const TTL_MS = 20_000;
/** Per shop: each one checks its own accounts. */
const last = new Map<string, { at: number; report: HealthReport }>();
const inflight = new Map<string, Promise<HealthReport>>();

const respond = (report: HealthReport) => Response.json(report, { status: report.overall === "down" ? 503 : 200 });

export const GET = shopRoute(async (request) => {
  const id = tenantId();
  const seen = last.get(id);
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  if (!fresh && seen && Date.now() - seen.at < TTL_MS) return respond(seen.report);
  const running = inflight.get(id) ?? buildHealthReport(getIntegrations()).finally(() => inflight.delete(id));
  inflight.set(id, running);
  const report = await running;
  last.set(id, { at: Date.now(), report });
  return respond(report);
});
