import "server-only";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { keyedHash } from "./auth/secret";
import type { Db } from "./db/client";
import { receipts } from "./db/schema";
import { getEnv } from "./env";
import { tenantId } from "./tenant";

/**
 * Proof of one attack, one action or one payment. Anyone with the link can open it, so a record never
 * holds a phone number, an email address or a full name. It is signed with the app secret: a record
 * changed in the database no longer matches its signature, and the page says so.
 */

export const ReceiptSchema = z.object({
  kind: z.enum(["attack", "action", "payment", "bulk"]),
  title: z.string(),
  /** stopped and got_through: attacks. done and failed: normal actions. received: a payment. */
  outcome: z.enum(["stopped", "got_through", "done", "failed", "received"]),
  mode: z.enum(["live", "mock"]),
  at: z.string(),
  shop: z.string(),
  summary: z.string(),
  rule: z.object({ id: z.string(), by: z.enum(["swytchcode", "bahi"]) }).nullable(),
  /** The Swytchcode CLI's own exit code. Null when the call was stopped before it, or there was no call. */
  exitCode: z.number().nullable(),
  /** Did the stopped call reach the provider? Null = there was no such call. */
  reached: z.boolean().nullable(),
  steps: z.array(z.object({ text: z.string(), ok: z.boolean() })),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
});
export type Receipt = z.infer<typeof ReceiptSchema>;

/** The same text for the same record, whatever order the database gives its keys back in. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
const sign = (id: string, record: unknown) => keyedHash(`receipt:${id}:${canonical(record)}`);

/** With a key (a payment id) the same thing gets one receipt, however often it is asked for. */
export async function makeReceipt(db: Db, input: Receipt, key?: string): Promise<string> {
  const record = ReceiptSchema.parse(input);
  const id = `rcp_${randomBytes(12).toString("hex")}`;
  const [made] = await db.insert(receipts).values({ id, workspace: tenantId(), key: key ? `${tenantId()}:${key}` : null, record, signature: sign(id, record) }).onConflictDoNothing().returning({ id: receipts.id });
  if (made) return id;
  const [old] = await db.select({ id: receipts.id }).from(receipts).where(eq(receipts.key, `${tenantId()}:${key}`));
  return old!.id;
}

/** By its unguessable id, for anyone who has it. */
export async function readReceipt(db: Db, id: string): Promise<{ id: string; receipt: Receipt; valid: boolean; signature: string } | null> {
  if (!/^rcp_[0-9a-f]{24}$/.test(id)) return null;
  const [row] = await db.select().from(receipts).where(eq(receipts.id, id));
  const p = row ? ReceiptSchema.safeParse(row.record) : null;
  return row && p?.success ? { id, receipt: p.data, valid: row.signature === sign(id, row.record), signature: row.signature } : null;
}

export function receiptUrl(id: string): string {
  return `${getEnv().BAHI_PUBLIC_URL.replace(/\/$/, "")}/receipt/${id}`;
}
