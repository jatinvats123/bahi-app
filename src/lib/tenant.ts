import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { getDb, type Db } from "./db/client";
import type { Workspace } from "./store/invoices";

/**
 * Whose work is running right now. The emergency stop is one switch per tenant and is read deep
 * inside the Swytchcode runtime, so the tenant travels with the async call instead of through
 * every adapter. Without a context it is the owner on the app database.
 */
interface Tenant {
  workspace: Workspace;
  db?: Db;
}

const storage = new AsyncLocalStorage<Tenant>();

export function asTenant<T>(tenant: Tenant, fn: () => Promise<T>): Promise<T> {
  return storage.run(tenant, fn);
}

export async function currentTenant(): Promise<{ workspace: Workspace; db: Db }> {
  const t = storage.getStore();
  return { workspace: t?.workspace ?? "owner", db: t?.db ?? (await getDb()) };
}
