import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { settings, type SettingsRow } from "../db/schema";
import { tenantId } from "../tenant";

/** Settings of the current shop. The first shop also switches the visitor demo off, so the id can be named. */
export async function getSettings(db: Db, workspace: string = tenantId()): Promise<SettingsRow> {
  const [row] = await db.select().from(settings).where(eq(settings.workspace, workspace));
  return row ?? { workspace, stopped: false, stoppedAt: null, stoppedBy: null, stageDays: null, msmeConfirmedAt: null, bankRateConfirmed: null, approvalInr: null, refundInr: null, trainingConsentAt: null };
}

export async function saveSettings(db: Db, patch: Partial<Omit<SettingsRow, "workspace">>, workspace: string = tenantId()): Promise<void> {
  await db.insert(settings).values({ workspace, ...patch }).onConflictDoUpdate({ target: settings.workspace, set: patch });
}

/** The emergency stop. One switch per shop; see src/lib/guardrails/stop.ts for where it is checked. */
export async function setStopped(db: Db, stopped: boolean, by: string, workspace?: string): Promise<void> {
  await saveSettings(db, { stopped, stoppedAt: stopped ? new Date() : null, stoppedBy: stopped ? by : null }, workspace);
}
