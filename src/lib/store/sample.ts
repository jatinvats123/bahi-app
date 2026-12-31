import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import { addDays, dayKey } from "../collect/schedule";
import type { Db } from "../db/client";
import { actions, customers, decisions, invoices, payments, replies, shops } from "../db/schema";
import { formatDateIST } from "../format";
import { tenantId } from "../tenant";

/**
 * A look around without connecting anything: made-up customers and bills in a shop of the visitor's own.
 * The customers have no email and no phone on purpose, so nothing can ever go out to them, also after
 * the owner connects a real account, and the reminder worker leaves these bills alone (isSample).
 */

const KEY = "sample-";
/** Made up: no reminder is ever planned or sent for it. */
export const isSample = (inv: { intentKey: string }): boolean => inv.intentKey.startsWith(KEY);
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

type Bill = { client: keyof typeof CLIENTS; work: string; inr: number; issued: number; due: number; paid?: number; pause?: "promise" | "paid_claim"; promised?: number };
const CLIENTS = {
  sharma: { name: "Sharma Traders", contact: "Rakesh Sharma", city: "Kanpur" },
  verma: { name: "Verma Sweets", contact: "Neha Verma", city: "Jaipur" },
  gupta: { name: "Gupta Electronics", contact: "Anil Gupta", city: "Lucknow" },
  khanna: { name: "Khanna Tailors", contact: "Simran Khanna", city: "Delhi" },
  iyer: { name: "Iyer Caterers", contact: "Lakshmi Iyer", city: "Chennai" },
} as const;
/** Days from today. */
const BILLS: Bill[] = [
  { client: "gupta", work: "Billing software setup", inr: 42_000, issued: -30, due: -15, paid: -12 },
  { client: "gupta", work: "Product catalogue shoot", inr: 24_000, issued: -14, due: 1, paid: 0 },
  { client: "khanna", work: "Logo refresh", inr: 9_500, issued: -12, due: -2, paid: 0 },
  { client: "sharma", work: "Festival flyer design", inr: 18_500, issued: -28, due: -8 },
  { client: "verma", work: "Instagram reels, 8 videos", inr: 32_000, issued: -25, due: -5, pause: "promise", promised: 2 },
  { client: "khanna", work: "Shop signboard", inr: 14_000, issued: -20, due: -3, pause: "paid_claim" },
  { client: "iyer", work: "Menu card print design", inr: 12_500, issued: -10, due: 4 },
  { client: "sharma", work: "Invoice template", inr: 6_000, issued: -6, due: 9 },
];

export async function hasSample(db: Db): Promise<boolean> {
  return (await db.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.workspace, tenantId()), like(invoices.intentKey, `${KEY}%`))).limit(1)).length > 0;
}

/** Fill the current shop and finish its setup. False when it already has customers or is already set up. */
export async function fillSample(db: Db, now = new Date()): Promise<boolean> {
  const workspace = tenantId();
  const today = dayKey(now);
  return db.transaction(async (tx) => {
    // Two clicks at once must not fill it twice.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${KEY}${workspace}`}))`);
    const [shop] = await tx.select({ step: shops.onboardingStep }).from(shops).where(eq(shops.id, workspace));
    const [known] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.workspace, workspace)).limit(1);
    if (!shop || shop.step === null || known) return false;

    const names = Object.keys(CLIENTS) as (keyof typeof CLIENTS)[];
    const ids = Object.fromEntries(names.map((c) => [c, `cl_${randomBytes(6).toString("hex")}`])) as Record<keyof typeof CLIENTS, string>;
    await tx.insert(customers).values(names.map((c) => ({ id: ids[c], workspace, ...CLIENTS[c], email: "", phone: null, aliases: [CLIENTS[c].name.split(" ")[0]!], language: "english" as const })));

    const rows = BILLS.map((b, i) => ({ ...b, id: `INV-${randomBytes(4).toString("hex").toUpperCase()}`, key: `${KEY}${i + 1}` }));
    await tx.insert(invoices).values(rows.map((b) => ({
      id: b.id, workspace, customerId: ids[b.client], description: b.work, amountPaise: b.inr * 100, paidPaise: b.paid === undefined ? 0 : b.inr * 100,
      issuedOn: addDays(today, b.issued), dueOn: addDays(today, b.due), paidOn: b.paid === undefined ? null : addDays(today, b.paid), status: b.paid === undefined ? ("sent" as const) : ("paid" as const),
      referenceId: `${b.key}-${workspace}`, intentKey: b.key, provider: "razorpay" as const, pauseReason: b.pause ?? null, promisedOn: b.promised === undefined ? null : addDays(today, b.promised),
    })));
    await tx.insert(payments).values(rows.filter((b) => b.paid !== undefined).map((b) => ({ id: `${b.key}-${workspace}`, invoiceId: b.id, provider: "owner", amountPaise: b.inr * 100, source: "owner" as const, paidAt: new Date(`${addDays(today, b.paid!)}T00:30:00+05:30`) })));

    const promise = rows.find((b) => b.pause === "promise")!;
    const claim = rows.find((b) => b.pause === "paid_claim")!;
    const promisedOn = addDays(today, promise.promised!);
    const said = { promise: `Sorry for the delay. I will pay on ${day(promisedOn)}.`, claim: "Payment is done, please check." };
    const reply = (b: typeof promise, text: string, label: string, promisedDate: string | null, hoursAgo: number) => ({ id: `${KEY}${label}-${workspace}`, workspace, customerId: ids[b.client], invoiceId: b.id, text, receivedAt: new Date(now.getTime() - hoursAgo * 3_600_000), model: "sample", label, promisedDate, confidence: 1, handled: true });
    await tx.insert(replies).values([reply(promise, said.promise, "promise", promisedOn, 20), reply(claim, said.claim, "paid_claim", null, 3)]);
    await tx.insert(decisions).values({ id: `${KEY}decision-${workspace}`, workspace, kind: "confirm_payment", key: `${KEY}paid-${workspace}`, customerId: ids[claim.client], invoiceId: claim.id, replyId: `${KEY}paid_claim-${workspace}`, title: `Did the money arrive? ${CLIENTS[claim.client].name}, ${claim.id}`, detail: `"${said.claim}" No payment is in the ledger.` });
    await tx.insert(actions).values([
      { workspace, customerId: ids[promise.client], invoiceId: promise.id, what: `Promise saved: ${CLIENTS[promise.client].name}`, trigger: `Reply: "${said.promise}"`, rule: "A customer who names a day is left alone until then", result: `No reminder before ${day(promisedOn)}` },
      { workspace, customerId: ids[claim.client], invoiceId: claim.id, what: `Says it is paid: ${CLIENTS[claim.client].name}`, trigger: `Reply: "${said.claim}"`, rule: "A message never marks a bill as paid, you do", result: "Reminders wait for your answer" },
    ]);
    await tx.update(shops).set({ onboardingStep: null }).where(eq(shops.id, workspace));
    return true;
  });
}
