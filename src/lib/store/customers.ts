import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers, type CustomerRow } from "../db/schema";
import type { Client } from "../ledger";
import { tenantDb, tenantId } from "../tenant";

/** The current shop's customers. Reminders and invoices only ever go to the address or number kept here. */

export function toClient(r: CustomerRow): Client {
  return {
    id: r.id,
    name: r.name,
    contact: r.contact,
    email: r.email,
    ...(r.phone ? { phone: r.phone } : {}),
    city: r.city,
    aliases: r.aliases,
    ...(r.paypalEmail ? { paypalEmail: r.paypalEmail } : {}),
    currency: r.currency,
  };
}

export async function listClients(db: Db = tenantDb()): Promise<Client[]> {
  return (await db.select().from(customers).where(eq(customers.workspace, tenantId())).orderBy(asc(customers.createdAt), asc(customers.id))).map(toClient);
}

export type ClientInput = Pick<Client, "name"> & Partial<Pick<Client, "contact" | "email" | "phone" | "city">>;

export async function addClient(db: Db, c: ClientInput): Promise<Client> {
  const [row] = await db
    .insert(customers)
    .values({ id: `cl_${randomBytes(6).toString("hex")}`, workspace: tenantId(), name: c.name, contact: c.contact ?? "", email: c.email ?? "", phone: c.phone ?? null, city: c.city ?? "" })
    .returning();
  return toClient(row!);
}

export async function updateClient(db: Db, id: string, c: ClientInput): Promise<boolean> {
  const hit = await db
    .update(customers)
    .set({ name: c.name, contact: c.contact ?? "", email: c.email ?? "", phone: c.phone ?? null, city: c.city ?? "" })
    .where(and(eq(customers.id, id), eq(customers.workspace, tenantId())))
    .returning({ id: customers.id });
  return hit.length > 0;
}
