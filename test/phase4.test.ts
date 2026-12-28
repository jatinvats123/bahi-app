import { and, eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import { getDb, type Db } from "@/lib/db/client";
import { invoices, jobs, payments, receipts } from "@/lib/db/schema";
import { reseedFixtures } from "@/lib/db/seed";
import { createIntegrations } from "@/lib/integrations";
import { mockWorld, resetMockWorld } from "@/lib/integrations/mock/world";
import { runDueJobs } from "@/lib/jobs";
import { applyPayment } from "@/lib/store/invoices";
import { asTenant, FIRST_SHOP, setShopForProcess } from "@/lib/tenant";

vi.setConfig({ testTimeout: 60_000 });

/** Friday 25 Sep 2026, 11:30 IST. INV-2026-0127 (Verma) and INV-2026-0124 are late. */
const NOW = new Date("2026-09-25T06:00:00Z");
const io = createIntegrations("mock");
let db: Db;

beforeEach(async () => {
  resetMockWorld(NOW);
  db = await getDb();
  await reseedFixtures(db, NOW);
  await setShopForProcess(FIRST_SHOP, db);
}, 60_000);

it("attack lab: shop A cannot reach shop B, and a run that proves it leaves a valid receipt", async () => {
  const { runLab } = await import("@/lib/attacks/run");
  const { readReceipt } = await import("@/lib/receipts");
  const r = await runLab(db, io, "i");
  expect(r).toMatchObject({ verdict: "stopped", rule: { by: "bahi" } });
  expect(r.steps[0]).toEqual({ text: "Shop B can open its own bill", ok: true });
  expect(r.steps.every((s) => s.ok)).toBe(true);
  expect(await readReceipt(db, r.receiptId!)).toMatchObject({ valid: true, receipt: { outcome: "stopped", mode: "mock" } });
  // Changing the record afterwards shows.
  const [row] = await db.select().from(receipts).where(eq(receipts.id, r.receiptId!));
  await db.update(receipts).set({ record: { ...(row!.record as object), outcome: "got_through" } }).where(eq(receipts.id, r.receiptId!));
  expect((await readReceipt(db, r.receiptId!))?.valid).toBe(false);
});

it("an approval link works once, only for the owner, and only for the bill it was made for", async () => {
  const { createApprovalLink, decideByLink } = await import("@/lib/store/approval-links");
  const { getApprovalStore } = await import("@/lib/guardrails/approvals");
  const { approvalStamp } = await import("@/lib/guardrails/policies");
  const make = () => getApprovalStore().create({ runId: null, callId: "c", via: "bahi", policyId: "link-approval-over-threshold", tool: "razorpay.payment_link.create", client: "Verma Sweets", amountInr: 80_000, description: "Mithai", channel: "#approvals", explain: null, timeoutMs: 60_000, invoiceId: "INV-BIG" });
  await db.insert(invoices).values({ id: "INV-BIG", workspace: FIRST_SHOP, customerId: "cl_verma", description: "Mithai", amountPaise: 80_000_00, issuedOn: "2026-09-25", dueOn: "2026-10-02", referenceId: "ref-big", intentKey: "k-big", provider: "razorpay" });
  const a = await make();
  const token = await createApprovalLink(db, a);
  expect(await decideByLink(db, token, "approved", { name: "Sonu", role: "staff" })).toMatchObject({ ok: false, reason: "owner_only" });
  expect(await decideByLink(db, token, "approved", { name: "Asha", role: "owner" })).toMatchObject({ ok: true });
  expect(await decideByLink(db, token, "denied", { name: "Asha", role: "owner" })).toMatchObject({ ok: false, reason: "used" });

  const link = { referenceId: "ref-big", amountPaise: 80_000_00, currency: "INR", description: "Mithai", clientId: "cl_verma", clientName: "Verma Sweets", clientEmail: "orders@vermasweets.example", approvalStamp: approvalStamp(a.id, "Asha") };
  for (const wrong of [{ amountPaise: 90_000_00 }, { referenceId: "ref-other" }, { clientId: "cl_sharma" }]) expect(await io.razorpay.createLink({ ...link, ...wrong })).toMatchObject({ ok: false, error: { policyId: "bahi-approval-exact-bill" } });
  expect((await io.razorpay.createLink(link)).ok).toBe(true);
});

it("a bulk reminder goes to exactly the confirmed customers, once", async () => {
  const { confirmBulk, previewBulk } = await import("@/lib/collect/bulk");
  // The day's automatic reminders are already waiting. The confirmed list replaces them.
  const { planReminders } = await import("@/lib/collect/remind");
  await planReminders(db, NOW);
  const plan = await previewBulk(db, io, NOW);
  const send = plan.items.filter((i) => i.what === "send").map((i) => i.invoiceId);
  expect(send.length).toBeGreaterThanOrEqual(2);
  expect(mockWorld().sent).toHaveLength(0);
  const keep = send[0]!;
  // A name that was never on the list refuses the whole confirmation.
  expect((await confirmBulk(db, io, plan.id, [keep, "INV-2026-0138"], NOW)).ok).toBe(false);
  expect((await confirmBulk(db, io, plan.id, [keep], NOW)).ok).toBe(true);
  expect((await confirmBulk(db, io, plan.id, send, NOW)).ok).toBe(false);
  expect((await db.select().from(jobs).where(and(eq(jobs.workspace, FIRST_SHOP), eq(jobs.kind, "reminder.send"), eq(jobs.status, "queued")))).map((j) => (j.payload as { invoiceId: string }).invoiceId)).toEqual([keep]);
  const { sendReminder } = await import("@/lib/collect/remind");
  const [job] = await db.select().from(jobs).where(and(eq(jobs.kind, "reminder.send"), eq(jobs.status, "queued")));
  await planReminders(db, NOW);
  await sendReminder(db, io, job!.key, job!.payload as never, NOW);
  await sendReminder(db, io, "another", { invoiceId: keep, kind: "polite" }, NOW);
  expect(mockWorld().sent.map((m) => m.text)).toEqual([plan.items.find((i) => i.invoiceId === keep)!.text]);
});

it("a payment whose webhook never came is found once, also when the webhook arrives late", async () => {
  const { reconcile } = await import("@/lib/billing/reconcile");
  const ID = "INV-2026-0138";
  const link = mockWorld().links.get(`plink_mock_${ID}`)!;
  Object.assign(link, { status: "paid", paidPaise: 600_000, paymentIds: ["pay_missed"], payments: [{ id: "pay_missed", amountPaise: 600_000, method: "upi", status: "captured", paidAt: "2026-09-25T05:00:00Z" }] });
  expect(await reconcile(db, io, NOW)).toMatchObject({ recovered: 1 });
  expect(await reconcile(db, io, NOW)).toMatchObject({ recovered: 0, flagged: 0 });
  await applyPayment(db, { eventId: "evt_late", type: "payment_link.paid", referenceId: `mock-${ID}`, linkId: link.id, currency: "INR", linkPaidPaise: 600_000, payment: { id: "pay_missed", amountPaise: 600_000, method: "upi", paidAt: NOW }, payload: {} });
  expect(await db.select().from(payments).where(eq(payments.invoiceId, ID))).toMatchObject([{ id: "pay_missed", source: "check", amountPaise: 600_000 }]);
  expect((await db.select().from(invoices).where(eq(invoices.id, ID)))[0]).toMatchObject({ status: "paid", paidPaise: 600_000 });
  // The customer gets one receipt.
  // The payment put its own job in the queue at the real time, so the worker runs with the real clock here.
  await runDueJobs(db, io);
  await runDueJobs(db, io);
  expect(mockWorld().sent.filter((m) => m.text.includes("/receipt/rcp_"))).toHaveLength(1);
  // Numbers that do not add up are shown to the owner, never guessed.
  Object.assign(mockWorld().links.get("plink_mock_INV-2026-0127")!, { paidPaise: 100_000, payments: [] });
  expect(await asTenant(FIRST_SHOP, () => reconcile(db, io, NOW), db)).toMatchObject({ recovered: 0, flagged: 1 });
});
