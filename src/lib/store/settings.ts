import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { settings, type SettingsRow } from "../db/schema";
import type { Workspace } from "./invoices";

export async function getSettings(db: Db, workspace: Workspace = "owner"): Promise<SettingsRow> {
  const [row] = await db.select().from(settings).where(eq(settings.workspace, workspace));
  return row ?? { workspace, stopped: false, stoppedAt: null, stoppedBy: null, stageDays: null, msmeConfirmedAt: null, bankRateConfirmed: null };
}

export async function saveSettings(db: Db, workspace: Workspace, patch: Partial<Omit<SettingsRow, "workspace">>): Promise<void> {
  await db.insert(settings).values({ workspace, ...patch }).onConflictDoUpdate({ target: settings.workspace, set: patch });
}

/** The emergency stop. One switch per tenant; see src/lib/guardrails/stop.ts for where it is checked. */
export async function setStopped(db: Db, workspace: Workspace, stopped: boolean, by: string): Promise<void> {
  await saveSettings(db, workspace, { stopped, stoppedAt: stopped ? new Date() : null, stoppedBy: stopped ? by : null });
}
