import "server-only";
import { getEnv } from "./env";
import { getMockRunHistory } from "./fixtures";
import type { Invoice } from "./ledger";
import type { RunRecord } from "./run-record";
import { listInvoices } from "./store/invoices";
import { getRunRecord, listRuns } from "./store/runs";
import { FIRST_SHOP, tenantDb, tenantId } from "./tenant";

/**
 * Page data access. If the database cannot be read, pages say so with the reason
 * instead of pretending fixture data is real.
 */

export type Source = "fixtures" | "live" | "unavailable";

export interface LedgerData {
  source: Source;
  invoices: Invoice[];
  /** Why the live ledger could not be read (plain language). */
  problem?: string;
}

/** The ledger for pages. Reads the database; mock mode has its own, seeded from fixtures. */
export async function getLedger(now: Date = new Date()): Promise<LedgerData> {
  try {
    const invoices = await listInvoices(tenantDb(), { now });
    return { source: getEnv().SWYTCH_MODE === "mock" ? "fixtures" : "live", invoices };
  } catch (e) {
    console.error("[ledger] database read failed", e);
    return { source: "unavailable", invoices: [], problem: "Database tak pahunch nahi paaye. DATABASE_URL aur Postgres check karein." };
  }
}

/** Stored runs first; in mock mode an empty history falls back to sample runs. */
export async function getRunHistory(now: Date = new Date()): Promise<{ source: Source; runs: RunRecord[] }> {
  const runs = await listRuns();
  if (runs.length > 0) return { source: "live", runs };
  if (getEnv().SWYTCH_MODE === "mock" && tenantId() === FIRST_SHOP) return { source: "fixtures", runs: getMockRunHistory(now) };
  return { source: "live", runs: [] };
}

/** One run for replay: the store first; in mock mode the sample runs too. */
export async function getRun(runId: string, now: Date = new Date()): Promise<RunRecord | null> {
  const stored = await getRunRecord(runId);
  if (stored) return stored;
  if (getEnv().SWYTCH_MODE === "mock" && tenantId() === FIRST_SHOP) return getMockRunHistory(now).find((r) => r.runId === runId) ?? null;
  return null;
}
