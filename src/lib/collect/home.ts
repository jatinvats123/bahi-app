import "server-only";
import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { actions, customers, invoices, replies, type ActionRow, type DecisionRow } from "../db/schema";
import { formatDateIST, formatINR } from "../format";
import type { Workspace } from "../store/invoices";
import { getSettings } from "../store/settings";
import { leftInr, openBills, openDecisions, type Bill } from "./books";
import { addDays, dayDiff, dayKey } from "./schedule";

/** The owner's home screen: simple rules over the payment history, each with its reason in words. */

export type Risk = "low" | "medium" | "high" | "new";

export interface ExpectedBill {
  invoiceId: string;
  client: string;
  leftInr: number;
  /** Null when Bahi does not count on it. */
  expectedOn: string | null;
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
  replies: { id: string; client: string; text: string; label: string; corrected: boolean }[];
}

const AGES: { label: string; max: number }[] = [
  { label: "1 se 15 din", max: 15 },
  { label: "16 se 30 din", max: 30 },
  { label: "31 se 45 din", max: 45 },
  { label: "45 din se upar", max: Infinity },
];
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

export interface History {
  /** Bills paid in full, and how many days after the due date on average (never below 0). */
  paid: number;
  avgLate: number;
  brokenPromises: number;
}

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

async function histories(db: Db, workspace: Workspace, today: string): Promise<Map<string, History>> {
  const out = new Map<string, History>();
  const of = (id: string) => out.get(id) ?? out.set(id, { paid: 0, avgLate: 0, brokenPromises: 0 }).get(id)!;
  const paid = await db.select({ customer: invoices.customerId, dueOn: invoices.dueOn, paidOn: invoices.paidOn }).from(invoices).where(and(eq(invoices.workspace, workspace), isNotNull(invoices.paidOn)));
  for (const p of paid) {
    const h = of(p.customer);
    h.avgLate = (h.avgLate * h.paid + Math.max(0, dayDiff(p.dueOn, p.paidOn!))) / (h.paid + 1);
    h.paid++;
  }
  const said = await db
    .select({ customer: replies.customerId, on: sql<string>`coalesce(${replies.correctedDate}, ${replies.promisedDate})::text`, paidOn: invoices.paidOn })
    .from(replies)
    .innerJoin(invoices, eq(invoices.id, replies.invoiceId))
    .where(and(eq(replies.workspace, workspace), sql`coalesce(${replies.correctedLabel}, ${replies.label}) = 'promise'`, sql`coalesce(${replies.correctedDate}, ${replies.promisedDate}) is not null`));
  for (const s of said) if (s.on < today && (!s.paidOn || s.paidOn > s.on)) of(s.customer).brokenPromises++;
  return out;
}

const PAUSED: Record<string, string> = { owner: "Aapne reminder band kiye", paid_claim: "Payment ka daava, aapke jawab ka intezaar", needs_time: "Samay maanga, plan aapke saamne", unclear: "Jawab saaf nahi, aapse poocha" };

export async function getHome(db: Db, now = new Date(), workspace: Workspace = "owner"): Promise<HomeData> {
  const today = dayKey(now);
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const settings = await getSettings(db, workspace);
  const open = await openBills(db, workspace);
  const history = await histories(db, workspace, today);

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
    const h = history.get(b.inv.customerId) ?? { paid: 0, avgLate: 0, brokenPromises: 0 };
    const r = riskOf(h, late);
    const e = expectedDate(b, h, r.risk, today);
    bills.push({ invoiceId: b.inv.id, client: b.customer.name, leftInr: left, expectedOn: e.on, risk: r.risk, reason: r.reason === e.reason ? r.reason : `${e.reason}; ${r.reason}` });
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
    decisions: (await openDecisions(db, workspace)).map((d) => ({ id: d.id, kind: d.kind, title: d.title, detail: d.detail, payload: d.payload, invoiceId: d.invoiceId, at: d.createdAt.toISOString() })),
    paused: open.flatMap((b) => {
      const why = b.customer.pauseReason ? (b.customer.pauseReason === "dispute" ? "Vivaad chal raha hai" : "Customer naraz, messages band") : b.inv.pauseReason === "promise" && b.inv.promisedOn ? `${day(b.inv.promisedOn)} ka wada` : PAUSED[b.inv.pauseReason ?? ""];
      return why ? [{ invoiceId: b.inv.id, client: b.customer.name, why }] : [];
    }),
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
    `Namaste, ${business}. Aaj ${day(h.today)}.`,
    `Aana baaki: ${formatINR(h.dueInr)} (${h.dueCount} bill).`,
    `Late: ${formatINR(late)}${worst ? `, sabse purana ${worst.label}` : ""}.`,
    `Aaj ke wade: ${h.promisesToday.length ? `${h.promisesToday.length} (${names})` : "koi nahi"}.`,
    `Is mahine umeed: ${formatINR(h.expectedThisMonthInr)}.`,
    `Aapke faisle: ${h.decisions.length || "koi nahi"}.`,
  ].join("\n");
}
