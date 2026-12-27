import "server-only";
import { and, countDistinct, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { connections } from "../db/schema";
import { tenantDb, tenantId } from "../tenant";

/** Which accounts the current shop has connected. Swytchcode has the last word: see markDisconnected. */

export type ConnectionStatus = "connected" | "pending" | "none";

export async function connectionMap(db: Db = tenantDb()): Promise<Map<string, ConnectionStatus>> {
  const rows = await db.select().from(connections).where(eq(connections.workspace, tenantId()));
  return new Map(rows.map((r) => [r.provider, r.status]));
}

export async function isConnected(provider: string, db: Db = tenantDb()): Promise<boolean> {
  return (await connectionMap(db)).get(provider) === "connected";
}

export async function setConnection(provider: string, status: ConnectionStatus, db: Db = tenantDb()): Promise<void> {
  const workspace = tenantId();
  if (status === "none") await db.delete(connections).where(and(eq(connections.workspace, workspace), eq(connections.provider, provider)));
  else await db.insert(connections).values({ workspace, provider, status }).onConflictDoUpdate({ target: [connections.workspace, connections.provider], set: { status, updatedAt: new Date() } });
}

/** How many shops use a place in the Swytchcode plan. A count only, nothing about the shops. */
export async function connectedShops(db: Db): Promise<number> {
  const [r] = await db.select({ n: countDistinct(connections.workspace) }).from(connections).where(eq(connections.status, "connected"));
  return r?.n ?? 0;
}
