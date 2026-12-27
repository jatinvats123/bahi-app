import "server-only";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getClients } from "./fixtures";
import { ClientSchema, type Client } from "./ledger";

/**
 * The client file of the install's first shop, read once when that shop is created
 * (src/lib/db/first-shop.ts). After that the customers table is the only list.
 * fixtures/clients.json has placeholder addresses; data/clients.local.json (gitignored) overrides
 * them by client id: [{ "id": "cl_sharma", "email": "you+sharma@gmail.com", "phone": "+91..." }]
 */
const LOCAL_FILE = path.join(process.cwd(), "data", "clients.local.json");
const OverrideSchema = z.array(ClientSchema.partial().extend({ id: z.string() }));

export function clientFile(): Client[] {
  const base = getClients();
  if (!existsSync(LOCAL_FILE)) return base;
  const overrides = new Map(OverrideSchema.parse(JSON.parse(readFileSync(LOCAL_FILE, "utf8"))).map((o) => [o.id, o]));
  return base.map((c) => ClientSchema.parse({ ...c, ...overrides.get(c.id) }));
}
