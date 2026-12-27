import { z } from "zod";
import { bankRateVersion } from "@/lib/collect/bank-rate";
import { getBill, recordAction } from "@/lib/collect/books";
import { clearCustomerPause } from "@/lib/collect/replies";
import { parseStageDays, STAGES } from "@/lib/collect/schedule";
import { getDb } from "@/lib/db/client";
import { ownerWrite } from "@/lib/owner-api";
import { updateInvoice } from "@/lib/store/invoices";
import { saveSettings } from "@/lib/store/settings";

export const runtime = "nodejs";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Body = z.discriminatedUnion("do", [
  z.object({ do: z.literal("timing"), days: z.record(z.enum(STAGES), z.number().int().min(1).max(180)) }),
  z.object({ do: z.literal("msme"), on: z.boolean(), rate: z.string().optional() }),
  z.object({ do: z.literal("terms"), invoiceId: z.string(), acceptedOn: Day, agreedOn: Day.nullable() }),
  z.object({ do: z.literal("resume"), invoiceId: z.string() }),
]);

/** POST /api/collections -> the owner's collection settings and per-bill terms. */
export async function POST(request: Request) {
  return ownerWrite(request, Body, async (b) => {
    const db = await getDb();
    switch (b.do) {
      case "timing": {
        const days = parseStageDays(b.days);
        if (STAGES.some((s) => days[s] !== b.days[s])) return { ok: false, message: "Har stage pichhle se baad mein honi chahiye." };
        await saveSettings(db, "owner", { stageDays: days });
        return { ok: true, message: "Timing save ho gayi." };
      }
      case "msme":
        // The owner confirms the exact rate they saw; if it changed meanwhile, they look again.
        if (b.on && b.rate !== bankRateVersion()) return { ok: false, message: "Bank rate badal gaya hai. Page dobara kholein." };
        await saveSettings(db, "owner", b.on ? { msmeConfirmedAt: new Date(), bankRateConfirmed: b.rate } : { msmeConfirmedAt: null, bankRateConfirmed: null });
        return { ok: true, message: b.on ? "Byaaj ka estimate chalu." : "Byaaj ka estimate band." };
      case "terms": {
        const bill = await getBill(db, b.invoiceId);
        if (!bill || bill.inv.workspace !== "owner") return { ok: false, message: "Bill nahi mila." };
        await updateInvoice(db, b.invoiceId, { acceptedOn: b.acceptedOn, termsAgreed: b.agreedOn !== null, ...(b.agreedOn ? { dueOn: b.agreedOn } : {}) });
        return { ok: true, message: "Save ho gaya." };
      }
      case "resume": {
        const bill = await getBill(db, b.invoiceId);
        if (!bill || bill.inv.workspace !== "owner") return { ok: false, message: "Bill nahi mila." };
        await updateInvoice(db, b.invoiceId, { pauseReason: null, promisedOn: null, plan: null });
        if (bill.customer.pauseReason) await clearCustomerPause(db, bill.inv.customerId, b.invoiceId);
        await recordAction(db, { customerId: bill.inv.customerId, invoiceId: b.invoiceId }, { what: `Reminder phir chalu: ${bill.customer.name} (${b.invoiceId})`, trigger: "Aapne kaha", rule: "Roke hue bill sirf aap chalu karte hain", result: "Agla reminder apne samay par" });
        return { ok: true, message: "Reminder phir se chalenge." };
      }
    }
  });
}
