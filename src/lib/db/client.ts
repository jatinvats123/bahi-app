import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { getEnv } from "../env";
import * as schema from "./schema";

/**
 * One Postgres, three homes:
 * - DATABASE_URL set: that server (production, docker compose).
 * - live without DATABASE_URL: embedded Postgres (PGlite) in data/pg, one process only.
 * - mock mode, public demo and tests: PGlite in memory, seeded from fixtures/.
 * Migrations in drizzle/ run once per process before the first query.
 */

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

/** Embedded Postgres. No folder = in memory. */
export async function openEmbedded(folder?: string): Promise<Db> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([import("@electric-sql/pglite"), import("drizzle-orm/pglite"), import("drizzle-orm/pglite/migrator")]);
  if (folder) mkdirSync(path.dirname(folder), { recursive: true });
  const db = drizzle(new PGlite(folder), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as Db;
}

async function openServer(url: string): Promise<Db> {
  const [{ Pool }, { drizzle }, { migrate }] = await Promise.all([import("pg"), import("drizzle-orm/node-postgres"), import("drizzle-orm/node-postgres/migrator")]);
  const pool = new Pool({ connectionString: url, max: 10 });
  pool.on("error", (e) => console.error("[db] idle connection failed", e.message));
  const db = drizzle(pool, { schema });
  // Two processes starting together must not migrate at the same time.
  const lock = await pool.connect();
  try {
    await lock.query("select pg_advisory_lock(7242001)");
    await migrate(db, { migrationsFolder: MIGRATIONS });
  } finally {
    await lock.query("select pg_advisory_unlock(7242001)").catch(() => undefined);
    lock.release();
  }
  return db as unknown as Db;
}

async function open(): Promise<Db> {
  const env = getEnv();
  if (env.SWYTCH_MODE === "mock") {
    const db = await openEmbedded();
    const { seedFixtures } = await import("./seed");
    await seedFixtures(db);
    return db;
  }
  const db = await (env.DATABASE_URL ? openServer(env.DATABASE_URL) : openEmbedded(path.join(process.cwd(), "data", "pg")));
  const { upgradeFirstShop } = await import("./first-shop");
  await upgradeFirstShop(db);
  return db;
}

const KEY = Symbol.for("bahi.db");
type WithDb = typeof globalThis & { [KEY]?: Promise<Db> };

/** The process-wide database (survives dev reloads). A failed start is retried on the next call. */
export function getDb(): Promise<Db> {
  const g = globalThis as WithDb;
  g[KEY] ??= open().catch((e: unknown) => {
    g[KEY] = undefined;
    throw e;
  });
  return g[KEY];
}
