import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { clientFile } from "../clients";
import { getEnv } from "../env";
import { RunRecordSchema } from "../run-record";
import { FIRST_SHOP, GUEST_SHOP } from "../tenant";
import type { Db } from "./client";
import { connections, customers, invoices, runs, shops } from "./schema";

/**
 * The first shop holds the books from before there were accounts. Its details come from the
 * environment and the client file, once. `npm run shop -- claim <email>` gives it to a signed-up person.
 */
export async function createFirstShop(db: Db): Promise<void> {
  const env = getEnv();
  const made = await db.insert(shops).values({ id: FIRST_SHOP, name: env.BUSINESS_NAME, email: env.BUSINESS_EMAIL ?? null }).onConflictDoNothing().returning({ id: shops.id });
  // Mock mode fills the sample shop again after "Reset demo data".
  if (!made.length && env.SWYTCH_MODE !== "mock") return;
  for (const c of clientFile()) {
    const known = { phone: c.phone ?? null, city: c.city, aliases: c.aliases, paypalEmail: c.paypalEmail ?? null };
    await db
      .insert(customers)
      .values({ id: c.id, workspace: FIRST_SHOP, name: c.name, contact: c.contact, email: c.email, currency: c.currency, ...known })
      .onConflictDoUpdate({ target: customers.id, set: known, setWhere: eq(customers.workspace, FIRST_SHOP) });
  }
  if (env.SWYTCH_MODE === "mock") {
    // The sample shop has everything connected; shops made in mock mode start with nothing, like real ones.
    await db.insert(connections).values(["razorpay", "paypal", "gmail", "slack", "twilio", "telegram", "notion"].map((provider) => ({ workspace: FIRST_SHOP, provider, status: "connected" as const }))).onConflictDoNothing();
    await db.insert(connections).values(["razorpay", "twilio"].map((provider) => ({ workspace: GUEST_SHOP, provider, status: "connected" as const }))).onConflictDoNothing();
    return;
  }
  await importOldRuns(db);
}

/** Run history used to be data/runs.json. */
async function importOldRuns(db: Db): Promise<void> {
  const text = await readFile(path.join(process.cwd(), "data", "runs.json"), "utf8").catch(() => null);
  if (!text) return;
  try {
    const list = (JSON.parse(text) as { runs?: unknown[] }).runs ?? [];
    const ok = list.flatMap((r) => RunRecordSchema.safeParse(r).data ?? []);
    if (ok.length) await db.insert(runs).values(ok.map((record) => ({ id: record.runId, workspace: FIRST_SHOP, startedAt: new Date(record.startedAt), record }))).onConflictDoNothing();
  } catch (e) {
    console.warn("[db] data/runs.json could not be read, so old runs are not in the history", e);
  }
}

/** An install that already has books gets its first shop on the first start after the upgrade. */
export async function upgradeFirstShop(db: Db): Promise<void> {
  const [old] = await db.select({ n: sql`1` }).from(invoices).where(eq(invoices.workspace, FIRST_SHOP)).limit(1);
  if (old) await createFirstShop(db);
}
