import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { openEmbedded, type Db } from "../db/client";
import { invoices, jobs } from "../db/schema";
import { reseedFixtures } from "../db/seed";
import { createIntegrations } from "../integrations";
import { mockWorld, resetMockWorld } from "../integrations/mock/world";
import { runDueJobs } from "../jobs";
import { markPaidByOwner } from "../store/invoices";
import { setStopped } from "../store/settings";
import { resolveDatePhrase } from "./dates";
import { msmeDeadline, msmeInterest } from "./interest";
import { queueReminder } from "./remind";
import { FIRST_SHOP, setShopForProcess } from "../tenant";

/** Friday 25 Sep 2026, 11:30 IST. Verma's bill is 5 days late, Sharma's was reminded 3 days ago. */
const NOW = new Date("2026-09-25T06:00:00Z");
const VERMA = "INV-2026-0127";
const io = createIntegrations("mock");
let db: Db;

const toVerma = () => mockWorld().sent.filter((m) => m.text.includes(VERMA));
const reminderJobs = () => db.select().from(jobs).where(eq(jobs.kind, "reminder.send")).then((all) => all.filter((j) => (j.payload as { invoiceId: string }).invoiceId === VERMA));

beforeEach(async () => {
  resetMockWorld(NOW);
  db ??= await openEmbedded();
  await reseedFixtures(db, NOW);
  await setShopForProcess(FIRST_SHOP, db);
}, 30_000);

describe("collections agent", () => {
  it("the stop switch holds a queued send, also when pressed mid-job, and it goes out after the restart", async () => {
    await queueReminder(db, { invoiceId: VERMA, kind: "polite" }, NOW);
    await setStopped(db, true, "test");
    await runDueJobs(db, io, NOW);
    expect(mockWorld().sent).toHaveLength(0);
    expect((await reminderJobs())[0]).toMatchObject({ status: "queued", attempts: 0 });

    // Pressed between the last check of the bill and the send itself.
    await setStopped(db, false, "test");
    const pressed = { ...io, razorpay: { ...io.razorpay, getLink: async (id: string) => (await setStopped(db, true, "test"), io.razorpay.getLink(id)) } };
    await runDueJobs(db, pressed, NOW);
    expect(mockWorld().sent).toHaveLength(0);
    expect((await reminderJobs())[0]).toMatchObject({ status: "queued", attempts: 0 });

    await setStopped(db, false, "test");
    await runDueJobs(db, io, NOW);
    expect(toVerma()).toHaveLength(1);
  });

  it("sends no reminder when the bill was paid after it was queued", async () => {
    await queueReminder(db, { invoiceId: VERMA, kind: "polite" }, NOW);
    await markPaidByOwner(db, VERMA, NOW);
    await runDueJobs(db, io, NOW);
    expect(toVerma()).toHaveLength(0);
    expect((await reminderJobs())[0]?.status).toBe("done");
  });

  it("works out dates from the day the message was sent", () => {
    const wed = new Date("2026-12-23T06:00:00Z");
    const on = (text: string, at = wed) => resolveDatePhrase(text, at)?.date;
    expect(on("kal de dunga")).toBe("2026-12-24");
    expect(on("agle hafte dunga")).toBe("2026-12-30");
    expect(on("अगले हफ्ते दूंगा")).toBe("2026-12-30");
    expect(on("salary ke baad")).toBe("2027-01-07");
    expect(on("2-3 din mein")).toBe("2026-12-26");
    expect(on("agle hafte somvar ko")).toBe("2026-12-28");
    // 01:00 IST on the 24th is still the 23rd in UTC.
    expect(on("kal", new Date("2026-12-23T19:30:00Z"))).toBe("2026-12-25");
    // Not one clear day: null means "ask the owner".
    for (const vague of ["jaldi kar dunga", "kal ya parso", "agle mahine", "60 din baad"]) expect(on(vague), vague).toBeNull();
    expect(resolveDatePhrase("kal bhej diya", wed)).toBeNull();
  });

  it("charges three times the bank rate, compounded monthly, from the day after the MSMED deadline", () => {
    expect(msmeDeadline("2026-01-01", null)).toBe("2026-01-16");
    expect(msmeDeadline("2026-01-01", "2026-01-20")).toBe("2026-01-20");
    expect(msmeDeadline("2026-01-01", "2026-06-01")).toBe("2026-02-15");
    const at = (asOf: string, more = {}) => msmeInterest({ principalPaise: 1_00_000_00, deadline: "2026-01-31", asOf, rates: [{ from: "2020-01-01", pct: 6 }], ...more });
    // 18% a year = 1.5% a month: 1,500 for February, 1,522.50 for March.
    expect(at("2026-02-28")).toMatchObject({ interestPaise: 1_500_00, from: "2026-02-01", ratePct: 18 });
    expect(at("2026-03-31").interestPaise).toBe(3_022_50);
    expect(at("2026-01-31").interestPaise).toBe(0);
    expect(at("2026-03-31", { payments: [{ on: "2026-03-01", amountPaise: 50_000_00 }] }).interestPaise).toBe(2_272_50);
    // A rate change counts from its own day: March at 24% on 1,01,500.
    expect(at("2026-03-31", { rates: [{ from: "2020-01-01", pct: 6 }, { from: "2026-03-01", pct: 8 }] }).interestPaise).toBe(3_530_00);
  });

  it("queues and sends the same reminder once, however often it is planned", async () => {
    const first = await queueReminder(db, { invoiceId: VERMA, kind: "polite" }, NOW);
    const again = await queueReminder(db, { invoiceId: VERMA, kind: "polite" }, NOW);
    expect([first.queued, again.queued]).toEqual([true, false]);
    await runDueJobs(db, io, NOW);
    await runDueJobs(db, io, NOW);
    expect((await reminderJobs()).map((j) => j.key)).toEqual([`remind:${VERMA}:polite:2026-09-25`]);
    expect(toVerma()).toHaveLength(1);
    expect((await db.select().from(invoices).where(eq(invoices.id, VERMA)))[0]).toMatchObject({ stage: "polite", lastReminderOn: "2026-09-25" });
  });
});
