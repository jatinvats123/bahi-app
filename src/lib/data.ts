import "server-only";
import { getDb } from "./db/client";
import { getEnv } from "./env";
import { getMockRunHistory, getScripts, type RunScript } from "./fixtures";
import type { Invoice } from "./ledger";
import type { RunRecord } from "./run-record";
import { listInvoices } from "./store/invoices";
import { getRunStore } from "./store/runs";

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
    const invoices = await listInvoices(await getDb(), { now });
    return { source: getEnv().SWYTCH_MODE === "mock" ? "fixtures" : "live", invoices };
  } catch (e) {
    console.error("[ledger] database read failed", e);
    return { source: "unavailable", invoices: [], problem: "Database tak pahunch nahi paaye. DATABASE_URL aur Postgres check karein." };
  }
}

export function getDemoScripts(): RunScript[] {
  return getEnv().SWYTCH_MODE === "mock" ? getScripts() : [];
}

/** Stored runs first; in mock mode an empty history falls back to sample runs. */
export async function getRunHistory(now: Date = new Date()): Promise<{ source: Source; runs: RunRecord[] }> {
  const runs = await getRunStore().list();
  if (runs.length > 0) return { source: "live", runs };
  if (getEnv().SWYTCH_MODE === "mock") return { source: "fixtures", runs: getMockRunHistory(now) };
  return { source: "live", runs: [] };
}

/** One run for replay: the store first; in mock mode the sample runs too. */
export async function getRun(runId: string, now: Date = new Date()): Promise<RunRecord | null> {
  const stored = await getRunStore().get(runId);
  if (stored) return stored;
  if (getEnv().SWYTCH_MODE === "mock") return getMockRunHistory(now).find((r) => r.runId === runId) ?? null;
  return null;
}
