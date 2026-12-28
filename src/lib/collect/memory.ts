import "server-only";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers, invoices, messages, replies, type MessageRow } from "../db/schema";
import { tenantId } from "../tenant";
import { dayDiff, type Stage, type StageDays } from "./schedule";
import type { Language } from "./text";

/**
 * What Bahi remembers about a customer, worked out from the books each time, so it can never go stale:
 * promises made, kept and broken, how late they usually pay, and where and how they answer.
 */

export interface Memory {
  /** Bills paid in full, and how many days after the due date on average (never below 0). */
  paid: number;
  avgLate: number;
  promises: number;
  kept: number;
  brokenPromises: number;
  language: Language;
  /** Where the customer last answered; null = never answered. */
  channel: MessageRow["channel"] | null;
}

export const NO_MEMORY: Memory = { paid: 0, avgLate: 0, promises: 0, kept: 0, brokenPromises: 0, language: "hinglish", channel: null };

/** One promise: said `at`, for the day `on`. */
export interface Promised {
  invoiceId: string;
  at: Date;
  on: string;
  paidOn: string | null;
}

/** A promise moved to a new day before it ran out is replaced, not broken. */
export function judgePromises(all: readonly Promised[], today: string): { kept: number; broken: number; open: number } {
  const out = { kept: 0, broken: 0, open: 0 };
  for (const p of all) {
    const day = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    if (p.paidOn && p.paidOn <= p.on) out.kept++;
    else if (all.some((q) => q !== p && q.invoiceId === p.invoiceId && q.at > p.at && day(q.at) <= p.on)) continue;
    else if (p.on < today) out.broken++;
    else out.open++;
  }
  return out;
}

export async function memories(db: Db, today: string): Promise<Map<string, Memory>> {
  const shop = tenantId();
  const out = new Map<string, Memory>();
  for (const c of await db.select({ id: customers.id, language: customers.language }).from(customers).where(eq(customers.workspace, shop))) out.set(c.id, { ...NO_MEMORY, language: c.language });
  for (const p of await db.select({ customer: invoices.customerId, dueOn: invoices.dueOn, paidOn: invoices.paidOn }).from(invoices).where(and(eq(invoices.workspace, shop), isNotNull(invoices.paidOn)))) {
    const m = out.get(p.customer);
    if (!m) continue;
    m.avgLate = (m.avgLate * m.paid + Math.max(0, dayDiff(p.dueOn, p.paidOn!))) / (m.paid + 1);
    m.paid++;
  }
  const said = await db
    .select({ customer: replies.customerId, invoiceId: invoices.id, at: replies.receivedAt, on: sql<string>`coalesce(${replies.correctedDate}, ${replies.promisedDate})::text`, paidOn: invoices.paidOn })
    .from(replies)
    .innerJoin(invoices, eq(invoices.id, replies.invoiceId))
    .where(and(eq(replies.workspace, shop), sql`coalesce(${replies.correctedLabel}, ${replies.label}) = 'promise'`, sql`coalesce(${replies.correctedDate}, ${replies.promisedDate}) is not null`));
  for (const [customer, list] of Map.groupBy(said, (s) => s.customer)) {
    const m = out.get(customer);
    if (!m) continue;
    const j = judgePromises(list, today);
    Object.assign(m, { promises: j.kept + j.broken + j.open, kept: j.kept, brokenPromises: j.broken });
  }
  const heard = await db.selectDistinctOn([messages.customerId], { customer: messages.customerId, channel: messages.channel }).from(messages).where(and(eq(messages.workspace, shop), eq(messages.direction, "in"), isNotNull(messages.customerId))).orderBy(messages.customerId, desc(messages.at));
  for (const h of heard) if (h.customer && out.has(h.customer)) out.get(h.customer)!.channel = h.channel;
  return out;
}

export type Tone = "soft" | "usual" | "direct";
export interface Approach {
  days: StageDays;
  tone: Tone;
  /** For "Why?". Null = nothing learned yet, the shop's usual timing. */
  why: string | null;
}

/** When and how to remind this customer. Stages keep their order and the owner's days stay the base. */
export function approachFor(m: Memory, days: StageDays): Approach {
  if (m.brokenPromises > 0) {
    const firm = Math.min(days.firm, Math.max(days.polite + 2, days.firm - 3));
    return { days: { ...days, firm }, tone: "direct", why: `${m.brokenPromises} ${m.brokenPromises === 1 ? "wada toot chuka hai" : "wade toot chuke hain"}, isliye seedhi baat aur doosra reminder ${firm} din par` };
  }
  if (m.paid < 2) return { days, tone: "usual", why: null };
  const late = Math.round(m.avgLate);
  if (late < 2) return { days, tone: "soft", why: `Pichhle ${m.paid} bill time par diye, isliye narm shabd` };
  const polite = Math.max(days.polite, Math.min(late + 1, days.firm - 2));
  return { days: { ...days, polite }, tone: "soft", why: `Aam taur par ${late} din baad de dete hain, isliye pehla reminder ${polite} din par, narm shabdon mein` };
}

/** The text for a stage in this tone. Final and notice always keep their own words. */
export function wordsFor<K extends string>(kind: K, tone: Tone): K | Stage {
  if (kind === "polite" && tone === "direct") return "firm";
  if (kind === "firm" && tone === "soft") return "polite";
  return kind;
}
