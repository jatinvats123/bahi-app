import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { eq } from "drizzle-orm";
import { getDb, type Db } from "./db/client";
import { settings, shops } from "./db/schema";
import { getEnv } from "./env";
import { LIMITS } from "./limits";

/**
 * Whose work is running right now. The shop travels with the async call, so every query, every
 * Swytchcode call and every policy reads the same id, and nobody has to pass it along.
 *
 * It is set in three places only: a signed-in request (src/lib/auth/session.ts, from the server
 * session), the job worker (from the job's row) and a verified webhook. There is no fallback:
 * code that runs without a shop throws instead of touching someone's data.
 */

/** The install's first shop: books from before there were accounts, and the sample shop in mock mode. */
export const FIRST_SHOP = "owner";
/** The sample shop's owner in mock mode, as in fixtures/inbox.json. Nothing is really sent there. */
const SAMPLE_OWNER = "owner@dukaansetu.example";
/** Visitors of /live. Never a real shop. */
export const GUEST_SHOP = "guest";

export interface Shop {
  id: string;
  name: string;
  email: string | null;
  slackOps: string;
  slackApprovals: string;
  slackAlerts: string;
  approvalThresholdInr: number;
  refundBlockThresholdInr: number;
}

interface Tenant {
  shop: Shop;
  db: Db;
}

/** One per process: Next loads this module again for each route bundle, and they must agree on the shop. */
const KEY = Symbol.for("bahi.tenant");
type Shared = typeof globalThis & { [KEY]?: { storage: AsyncLocalStorage<Tenant>; forProcess: Tenant | null } };
const shared = ((globalThis as Shared)[KEY] ??= { storage: new AsyncLocalStorage<Tenant>(), forProcess: null });

/** The first shop keeps reading its details from the environment, as it did before accounts. */
export function shopFromRows(id: string, row: typeof shops.$inferSelect | undefined, limits: { approvalInr: number | null; refundInr: number | null } | undefined): Shop {
  const env = getEnv();
  const first = id === FIRST_SHOP || id === GUEST_SHOP;
  const ops = first ? env.SLACK_OPS_CHANNEL : (row?.slackOps ?? "bahi-ops");
  return {
    id,
    name: row?.name ?? env.BUSINESS_NAME,
    email: row?.email ?? (first ? (env.BUSINESS_EMAIL ?? (env.SWYTCH_MODE === "mock" ? SAMPLE_OWNER : null)) : null),
    slackOps: ops,
    slackApprovals: first ? env.SLACK_APPROVALS_CHANNEL : (row?.slackApprovals ?? "approvals"),
    slackAlerts: first ? (env.SLACK_ALERTS_CHANNEL ?? ops) : ops,
    approvalThresholdInr: Math.min(limits?.approvalInr ?? env.APPROVAL_THRESHOLD_INR, Math.max(LIMITS.approvalInr.max, env.APPROVAL_THRESHOLD_INR)),
    refundBlockThresholdInr: Math.min(limits?.refundInr ?? env.REFUND_BLOCK_THRESHOLD_INR, Math.max(LIMITS.refundInr.max, env.REFUND_BLOCK_THRESHOLD_INR)),
  };
}

export async function loadShop(db: Db, id: string): Promise<Shop> {
  const [r] = await db.select().from(shops).leftJoin(settings, eq(settings.workspace, shops.id)).where(eq(shops.id, id));
  if (!r && id !== FIRST_SHOP && id !== GUEST_SHOP) throw new Error(`shop ${id} does not exist`);
  return shopFromRows(id, r?.shops, r?.settings ?? undefined);
}

/** Run `fn` for one shop. */
export async function asTenant<T>(shopId: string, fn: () => Promise<T>, db?: Db): Promise<T> {
  const d = db ?? (await getDb());
  const shop = await loadShop(d, shopId);
  return shared.storage.run({ shop, db: d }, fn);
}

/** Command-line scripts and unit tests work for one shop from start to end. Never called by the server. */
export async function setShopForProcess(shopId: string, db?: Db): Promise<void> {
  const d = db ?? (await getDb());
  shared.forProcess = { shop: await loadShop(d, shopId), db: d };
}

function current(): Tenant {
  const t = shared.storage.getStore() ?? shared.forProcess;
  if (!t) throw new Error("no shop is set for this work");
  return t;
}

export const currentShop = (): Shop => current().shop;
export const tenantId = (): string => current().shop.id;
export const tenantDb = (): Db => current().db;
