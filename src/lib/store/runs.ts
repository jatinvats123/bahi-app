import "server-only";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { runs } from "../db/schema";
import { RunRecordSchema, type RunRecord } from "../run-record";
import { tenantDb, tenantId } from "../tenant";

/** Run history of the current shop. */

const LISTED = 200;

export async function listRuns(db: Db = tenantDb()): Promise<RunRecord[]> {
  const rows = await db.select({ record: runs.record }).from(runs).where(eq(runs.workspace, tenantId())).orderBy(desc(runs.startedAt)).limit(LISTED);
  // A record from an older version that no longer parses is left out, not shown half.
  return rows.flatMap((r) => {
    const p = RunRecordSchema.safeParse(r.record);
    return p.success ? [p.data] : [];
  });
}

export async function getRunRecord(runId: string, db: Db = tenantDb()): Promise<RunRecord | null> {
  const [row] = await db.select({ record: runs.record }).from(runs).where(and(eq(runs.id, runId), eq(runs.workspace, tenantId())));
  const p = row ? RunRecordSchema.safeParse(row.record) : null;
  return p?.success ? p.data : null;
}

export async function saveRun(record: RunRecord, db: Db = tenantDb()): Promise<void> {
  const workspace = tenantId();
  const values = { startedAt: new Date(record.startedAt), record: RunRecordSchema.parse(record) };
  await db.insert(runs).values({ id: record.runId, workspace, ...values }).onConflictDoUpdate({ target: runs.id, set: values, setWhere: eq(runs.workspace, workspace) });
}
