import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { providerCalls } from "../db/schema";
import type { ExecError } from "../swytch/errors";
import { tenantDb, tenantId } from "../tenant";

/** A rule or a wrong input says nothing about the provider. */
const ABOUT_US: ReadonlySet<ExecError["kind"]> = new Set(["policy_blocked", "approval_required", "approval_denied", "validation"]);

/** Remember how a call to a provider ended, for the status page. Never gets in the way of the call. */
export async function noteCall(provider: string | undefined, error: Pick<ExecError, "kind"> | null): Promise<void> {
  if (!provider || (error && ABOUT_US.has(error.kind))) return;
  const set = error ? { failedAt: new Date(), problem: error.kind } : { okAt: new Date() };
  try {
    await tenantDb().insert(providerCalls).values({ workspace: tenantId(), provider, ...set }).onConflictDoUpdate({ target: [providerCalls.workspace, providerCalls.provider], set });
  } catch (e) {
    console.warn("[status] call not noted", e instanceof Error ? e.message : e);
  }
}

export async function lastCalls(db: Db) {
  return new Map((await db.select().from(providerCalls).where(eq(providerCalls.workspace, tenantId()))).map((r) => [r.provider, r]));
}
