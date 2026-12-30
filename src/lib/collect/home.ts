import "server-only";
import { and, desc, eq, gte } from "drizzle-orm";
import type { Db } from "../db/client";
import { actions, customers, replies, type ActionRow, type DecisionRow } from "../db/schema";
import { formatDateIST, formatINR } from "../format";
import { forOwner } from "../i18n/owner";
import { getSettings } from "../store/settings";
import { tenantId } from "../tenant";
import { leftInr, openBills, openDecisions, type Bill } from "./books";
import { openBulk, type BulkPlan } from "./bulk";
import { approachFor, memories, NO_MEMORY, type Memory } from "./memory";
import { addDays, dayDiff, dayKey, parseStageDays } from "./schedule";

/** The owner's home screen: simple rules over the payment history, each with its reason in words. */

export type Risk = "low" | "medium" | "high" | "new";

export interface ExpectedBill {
  invoiceId: string;
  client: string;
  leftInr: number;
  /** Null when Bahi does not count on it. */
  expectedOn: string | null;
  /** The customer named this date. */
  promised: boolean;
  risk: Risk;
  /** Why this date and this risk. */
  reason: string;
}

export interface HomeData {
  today: string;
  stopped: { by: string | null; at: string | null } | null;
  dueInr: number;
  dueCount: number;
  overdue: { label: string; inr: number; count: number }[];
  promisesToday: { invoiceId: string; client: string; leftInr: number; followUpToday: boolean }[];
  expectedThisMonthInr: number;
  bills: ExpectedBill[];
  decisions: (Pick<DecisionRow, "id" | "kind" | "title" | "detail" | "payload" | "invoiceId"> & { at: string })[];
  paused: { invoiceId: string; client: string; why: string }[];
  why: (Pick<ActionRow, "id" | "what" | "trigger" | "rule" | "result"> & { at: string })[];
  /** Customers with an open bill and something to remember. */
  memory: (Pick<Memory, "promises" | "kept" | "brokenPromises" | "paid" | "language" | "channel"> & { customerId: string; client: string; avgLate: number; why: string })[];
  /** A reminder list waiting for the owner. */
  bulk: BulkPlan | null;
  replies: { id: string; client: string; text: string; label: string; corrected: boolean }[];
}

const AGES: { label: string; max: number }[] = [
  { label: "1 se 15 din", max: 15 },
  { label: "16 se 30 din", max: 30 },
  { label: "31 se 45 din", max: 45 },
  { label: "45 din se upar", max: Infinity },
];
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

export type History = Pick<Memory, "paid" | "avgLate" | "brokenPromises">;

/** Simple rules, checked from worst to best. */
export function riskOf(h: History, lateNow: number): { risk: Risk; reason: string } {
  const past = h.paid ? `pichhle ${h.paid} bill average ${Math.round(h.avgLate)} din late` : "koi purana bill nahi";
  if (h.brokenPromises >= 2) return { risk: "high", reason: `${h.brokenPromises} wade toot chuke hain` };
  if (lateNow > 30) return { risk: "high", reason: `ye bill ${lateNow} din late hai` };
  if (h.paid && h.avgLate > 15) return { risk: "high", reason: past };
  if (h.brokenPromises === 1) return { risk: "medium", reason: "1 wada toot chuka hai" };
  if (lateNow > 7) return { risk: "medium", reason: `ye bill ${lateNow} din late hai` };
  if (h.paid && h.avgLate > 5) return { risk: "medium", reason: past };
  if (!h.paid) return { risk: "new", reason: past };
  return { risk: "low", reason: past };
}

/** When the money should come: the promise, else the due date plus the customer's usual delay. */
export function expectedDate(b: Bill, h: History, risk: Risk, today: string): { on: string | null; reason: string } {
  const { inv, customer } = b;
  if (customer.pauseReason) return { on: null, reason: customer.pauseReason === "dispute" ? "vivaad chal raha hai" : "customer naraz hai" };
  if (inv.pauseReason === "promise" && inv.promisedOn && inv.promisedOn >= today) return { on: inv.promisedOn, reason: `${day(inv.promisedOn)} ka wada` };
  if (risk === "high") return { on: null, reason: "bharosa kam, isliye gina nahi" };
  const usual = addDays(inv.dueOn, Math.round(h.avgLate));
  if (usual >= today) return { on: usual, reason: h.avgLate >= 1 ? `due ${day(inv.dueOn)}, aam taur par ${Math.round(h.avgLate)} din baad` : `due ${day(inv.dueOn)}` };
  return { on: addDays(today, 7), reason: "reminder ke baad ek hafte mein" };
}

const PAUSED: Record<string, string> = { owner: "Aapne reminder band kiye", paid_claim: "Payment ka daava, aapke jawab ka intezaar", broken: "2 wade toote, aapke faisle ka intezaar", needs_time: "Samay maanga, plan aapke saamne", unclear: "Jawab saaf nahi, aapse poocha" };

export async function getHome(db: Db, now = new Date()): Promise<HomeData> {
  const workspace = tenantId();
  const today = dayKey(now);
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const settings = await getSettings(db);
  const open = await openBills(db);
  const history = await memories(db, today);
  const stages = parseStageDays(settings.stageDays);

  const overdue = AGES.map((a) => ({ label: a.label, inr: 0, count: 0 }));
  const bills: ExpectedBill[] = [];
  for (const b of open) {
    const left = leftInr(b.inv);
    const late = Math.max(0, dayDiff(b.inv.dueOn, today));
    if (late > 0) {
      const row = overdue[AGES.findIndex((a) => late <= a.max)]!;
      row.inr += left;
      row.count++;
    }
    const h = history.get(b.inv.customerId) ?? NO_MEMORY;
    const r = riskOf(h, late);
    const e = expectedDate(b, h, r.risk, today);
    bills.push({ invoiceId: b.inv.id, client: b.customer.name, leftInr: left, expectedOn: e.on, promised: b.inv.pauseReason === "promise" && e.on !== null && e.on === b.inv.promisedOn, risk: r.risk, reason: r.reason === e.reason ? r.reason : `${e.reason}; ${r.reason}` });
  }
  const sum = (xs: { leftInr: number }[]) => xs.reduce((s, x) => s + x.leftInr, 0);

  const recent = await db.select().from(actions).where(eq(actions.workspace, workspace)).orderBy(desc(actions.id)).limit(12);
  const heard = await db.select().from(replies).innerJoin(customers, eq(customers.id, replies.customerId)).where(and(eq(replies.workspace, workspace), gte(replies.receivedAt, new Date(now.getTime() - 14 * 86_400_000)))).orderBy(desc(replies.receivedAt)).limit(6);
  return {
    today,
    stopped: settings.stopped ? { by: settings.stoppedBy, at: settings.stoppedAt?.toISOString() ?? null } : null,
    dueInr: open.reduce((s, b) => s + leftInr(b.inv), 0),
    dueCount: open.length,
    overdue,
    promisesToday: open
      .filter((b) => b.inv.pauseReason === "promise" && b.inv.promisedOn && b.inv.promisedOn <= today)
      .map((b) => ({ invoiceId: b.inv.id, client: b.customer.name, leftInr: leftInr(b.inv), followUpToday: b.inv.promisedOn! < today })),
    expectedThisMonthInr: sum(bills.filter((b) => b.expectedOn && b.expectedOn <= monthEnd)),
    bills: bills.sort((a, b) => (a.expectedOn ?? "9999").localeCompare(b.expectedOn ?? "9999")),
    decisions: (await openDecisions(db)).map((d) => ({ id: d.id, kind: d.kind, title: d.title, detail: d.detail, payload: d.payload, invoiceId: d.invoiceId, at: d.createdAt.toISOString() })),
    paused: open.flatMap((b) => {
      const why = b.customer.pauseReason ? (b.customer.pauseReason === "dispute" ? "Vivaad chal raha hai" : "Customer naraz, messages band") : b.inv.pauseReason === "promise" && b.inv.promisedOn ? `${day(b.inv.promisedOn)} ka wada` : PAUSED[b.inv.pauseReason ?? ""];
      return why ? [{ invoiceId: b.inv.id, client: b.customer.name, why }] : [];
    }),
    memory: [...new Map(open.map((b) => [b.customer.id, b.customer.name]))].flatMap(([customerId, client]) => {
      const m = history.get(customerId) ?? NO_MEMORY;
      if (!m.promises && !m.paid && !m.channel) return [];
      return [{ customerId, client, promises: m.promises, kept: m.kept, brokenPromises: m.brokenPromises, paid: m.paid, avgLate: Math.round(m.avgLate), language: m.language, channel: m.channel, why: approachFor(m, stages).why ?? "Abhi aam reminder, thodi aur jaankari chahiye" }];
    }),
    bulk: await openBulk(db, now),
    why: recent.map((a) => ({ id: a.id, what: a.what, trigger: a.trigger, rule: a.rule, result: a.result, at: a.at.toISOString() })),
    replies: heard.map((r) => ({ id: r.replies.id, client: r.customers.name, text: r.replies.text, label: r.replies.correctedLabel ?? r.replies.label, corrected: r.replies.correctedLabel !== null })),
  };
}

/** The 09:00 message: six lines at most. */
export function summaryText(h: HomeData, business: string): string {
  const late = h.overdue.reduce((s, a) => s + a.inr, 0);
  const worst = h.overdue.filter((a) => a.count).at(-1);
  const names = h.promisesToday.map((p) => p.client).slice(0, 3).join(", ");
  return [
    `Good morning, ${business}. ${day(h.today)}.`,
    `To receive: ${formatINR(h.dueInr)} (${h.dueCount} ${h.dueCount === 1 ? "bill" : "bills"}).`,
    `Late: ${formatINR(late)}${worst ? `, the oldest ${forOwner(worst.label)}` : ""}.`,
    `Promised for today: ${h.promisesToday.length ? `${h.promisesToday.length} (${names})` : "none"}.`,
    `Expected this month: ${formatINR(h.expectedThisMonthInr)}.`,
    `Waiting for your decision: ${h.decisions.length || "nothing"}.`,
  ].join("\n");
}
