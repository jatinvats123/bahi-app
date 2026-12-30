import { describe, expect, it } from "vitest";
import { detectLanguage, messageText, payButton, WELCOME } from "./text";

const HINGLISH = /\b(hai|ka|ke|ki|ko|se|nahi|namaste|baaki|karein|raseed)\b/i;

describe("customers who write Hinglish", () => {
  it("are understood, and answered in English", () => {
    const lang = detectLanguage("Friday ko de dunga")!;
    expect(lang).toBe("hinglish");
    const facts = { name: "Meena", business: "DukaanSetu", amountInr: 32_500, work: "photo shoot", invoiceId: "INV-1", dueOn: "2026-12-20", payUrl: "https://rzp.io/x", promisedOn: "2026-12-25", plan: [{ dueOn: "2027-01-05", amountPaise: 1_000_000 }], receiptUrl: "https://x.example/r" };
    for (const kind of ["invoice", "receipt", "polite", "firm", "final", "notice", "followup", "plan"] as const) {
      expect(messageText(kind, lang, facts)).toBe(messageText(kind, "english", facts));
      expect(messageText(kind, lang, facts)).not.toMatch(HINGLISH);
    }
    expect(WELCOME[lang]("Meena", "DukaanSetu")).not.toMatch(HINGLISH);
    expect(payButton(lang, facts.payUrl)?.text).toBe("Pay now");
  });
});
