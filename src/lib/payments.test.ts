import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ensureLink } from "./billing/links";
import { openEmbedded, type Db } from "./db/client";
import { payments } from "./db/schema";
import { reseedFixtures } from "./db/seed";
import { findPii } from "./guardrails/pii";
import { parseWebhook, validSignature } from "./integrations/razorpay/parse";
import type { CreateLinkInput, PaymentLink, RazorpayAdapter } from "./integrations/types";
import { applyPayment, getInvoice } from "./store/invoices";
import { FIRST_SHOP, setShopForProcess } from "./tenant";

const SECRET = "whsec_test";
const sign = (body: string, secret = SECRET) => createHmac("sha256", secret).update(body).digest("hex");

/** A payment_link webhook for the seeded 6,000 rupee invoice INV-2026-0138. */
function hook(event: "payment_link.paid" | "payment_link.partially_paid", payId: string, amount: number, linkPaid: number): string {
  return JSON.stringify({
    entity: "event",
    event,
    created_at: 1_790_000_000,
    payload: {
      payment_link: { entity: { id: "plink_mock_INV-2026-0138", reference_id: "mock-INV-2026-0138", currency: "INR", amount: 600_000, amount_paid: linkPaid } },
      payment: { entity: { id: payId, amount, status: "captured", method: "upi", created_at: 1_790_000_000 } },
    },
  });
}

let db: Db;
beforeEach(async () => {
  db ??= await openEmbedded();
  await reseedFixtures(db, new Date("2026-09-25T06:00:00Z"));
  await setShopForProcess(FIRST_SHOP, db);
}, 30_000);

describe("payments", () => {
  it("accepts only a correct signature over the exact raw body", () => {
    const body = hook("payment_link.paid", "pay_1", 600_000, 600_000);
    const raw = new TextEncoder().encode(body);
    expect(validSignature(raw, sign(body), SECRET)).toBe(true);
    expect(validSignature(raw, sign(body, "someone-else"), SECRET)).toBe(false);
    expect(validSignature(raw, null, SECRET)).toBe(false);
    // Same JSON, one extra space: a re-serialized body must not pass.
    expect(validSignature(new TextEncoder().encode(body.replace(":", ": ")), sign(body), SECRET)).toBe(false);
  });

  it("counts a repeated webhook once, by event id and by payment id", async () => {
    const event = parseWebhook(hook("payment_link.partially_paid", "pay_1", 200_000, 200_000), "evt_1")!;
    expect((await applyPayment(db, event)).result).toBe("applied");
    expect((await applyPayment(db, event)).result).toBe("duplicate");
    // A manual resend from the Razorpay dashboard carries a new event id for the same payment.
    await applyPayment(db, { ...event, eventId: "evt_1_resent" });
    expect(await db.select().from(payments).then((p) => p.filter((x) => x.invoiceId === "INV-2026-0138"))).toHaveLength(1);
    expect(await getInvoice(db, "INV-2026-0138")).toMatchObject({ paidInr: 2_000 });
  });

  it("moves an invoice from part paid to paid", async () => {
    const now = new Date("2026-09-25T06:00:00Z");
    await applyPayment(db, parseWebhook(hook("payment_link.partially_paid", "pay_1", 200_000, 200_000), "evt_1")!);
    expect(await getInvoice(db, "INV-2026-0138", now)).toMatchObject({ status: "part_paid", paidInr: 2_000, paidOn: null });
    await applyPayment(db, parseWebhook(hook("payment_link.paid", "pay_2", 400_000, 600_000), "evt_2")!);
    const done = await getInvoice(db, "INV-2026-0138", now);
    expect(done).toMatchObject({ status: "paid", paidInr: 6_000 });
    expect(done?.paidOn).not.toBeNull();
  });

  it("after a timeout finds the link it already made instead of making a second one", async () => {
    const made: PaymentLink[] = [];
    let creates = 0;
    const razorpay = {
      createLink: async (i: CreateLinkInput) => {
        creates++;
        made.push({ id: `plink_${creates}`, referenceId: i.referenceId, status: "created", amountPaise: i.amountPaise, paidPaise: 0, currency: "INR", url: "https://rzp.io/i/x", paymentIds: [] });
        return { ok: false, error: { kind: "timeout", message: "took longer than 45000 ms" }, ms: 0 };
      },
      findLink: async (ref: string) => ({ ok: true, value: made.find((l) => l.referenceId === ref) ?? null, ms: 0 }),
    } as unknown as RazorpayAdapter;
    const input: CreateLinkInput = { referenceId: "bahi-abc", amountPaise: 1_500_000, currency: "INR", description: "Website", clientId: "cl_sharma", clientName: "Sharma Traders", clientEmail: "s@x.in" };
    expect(await ensureLink(razorpay, input, {}, { waitsMs: [0] })).toMatchObject({ state: "ready", link: { id: "plink_1" } });
    expect(creates).toBe(1);

    // Nothing visible yet: say so and create nothing more.
    made.length = 0;
    const blind = { ...razorpay, findLink: async () => ({ ok: true as const, value: null, ms: 0 }) } as RazorpayAdapter;
    expect((await ensureLink(blind, input, {}, { waitsMs: [0, 1] })).state).toBe("unknown");
    expect(creates).toBe(2);
  });

  it("finds PAN and Aadhaar numbers but lets GSTINs and phone numbers through", () => {
    expect(findPii("PAN hai ABCPE1234F")).toEqual(["pan"]);
    expect(findPii("GSTIN 27ABCPE1234F1Z5")).toEqual([]);
    // 2345 6789 0124 has a valid Verhoeff digit, 0125 does not.
    expect(findPii("Aadhaar 2345 6789 0124")).toEqual(["aadhaar"]);
    expect(findPii("ref 2345 6789 0125")).toEqual([]);
    // Every Indian mobile written with 91 passes, whatever its checksum.
    for (let i = 0; i < 200; i++) expect(findPii(`Call 91${9_876_543_210 + i} or +91${9_876_543_210 + i}`)).toEqual([]);
    expect(findPii("card 4111 1111 1111 1111")).toEqual(["card"]);
  });
});
