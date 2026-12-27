import "server-only";
import type { Db } from "../db/client";
import { getEnv } from "../env";
import { formatDateIST, formatINR } from "../format";
import { getSettings } from "../store/settings";
import { paymentsOf } from "../store/invoices";
import { bankRateOn, bankRateVersion } from "./bank-rate";
import { getBill, leftInr, type Bill } from "./books";
import { INTEREST_LABEL, msmeDeadline, msmeInterest, type InterestResult } from "./interest";
import { dayKey } from "./schedule";

/** The formal notice: dates, principal and, when the owner has confirmed it applies, MSMED interest. */

export type InterestView =
  | { on: true; deadline: string; deadlineWhy: string; bankRatePct: number; interest: InterestResult; totalInr: number }
  /** Why no interest is shown, in words the owner can act on. */
  | { on: false; reason: "not_eligible" | "rate_not_confirmed" | "no_accepted_date" | "not_inr" | "not_late" };

export interface Notice {
  bill: Bill;
  principalInr: number;
  interest: InterestView;
  text: string;
}

const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`, { year: true });

export async function interestFor(db: Db, bill: Bill, asOf: string): Promise<InterestView> {
  const { inv } = bill;
  const s = await getSettings(db, inv.workspace as "owner" | "guest");
  if (!s.msmeConfirmedAt) return { on: false, reason: "not_eligible" };
  if (s.bankRateConfirmed !== bankRateVersion()) return { on: false, reason: "rate_not_confirmed" };
  if (inv.currency !== "INR") return { on: false, reason: "not_inr" };
  if (!inv.acceptedOn) return { on: false, reason: "no_accepted_date" };
  const deadline = msmeDeadline(inv.acceptedOn, inv.termsAgreed ? inv.dueOn : null);
  if (asOf <= deadline) return { on: false, reason: "not_late" };
  const paid = await paymentsOf(db, inv.id);
  const interest = msmeInterest({ principalPaise: inv.amountPaise, deadline, asOf, payments: paid.map((p) => ({ on: dayKey(p.paidAt), amountPaise: p.amountPaise })) });
  const deadlineWhy = !inv.termsAgreed ? "15 days after acceptance, as no date was agreed" : deadline === inv.dueOn ? "the agreed date" : "45 days after acceptance, the most the Act allows";
  return { on: true, deadline, deadlineWhy, bankRatePct: bankRateOn(asOf), interest, totalInr: leftInr(inv) + interest.interestPaise / 100 };
}

export async function buildNotice(db: Db, invoiceId: string, now = new Date()): Promise<Notice | null> {
  const bill = await getBill(db, invoiceId);
  if (!bill) return null;
  const { inv, customer } = bill;
  const asOf = dayKey(now);
  const interest = await interestFor(db, bill, asOf);
  const principalInr = leftInr(inv);
  const business = getEnv().BUSINESS_NAME;
  const lines = [
    "NOTICE OF OVERDUE PAYMENT",
    `Date: ${day(asOf)}`,
    `From: ${business}`,
    `To: ${customer.name}`,
    "",
    `Invoice: ${inv.id}`,
    `For: ${inv.description}`,
    `Invoice date: ${day(inv.issuedOn)}`,
    ...(inv.acceptedOn ? [`Goods or services accepted on: ${day(inv.acceptedOn)}`] : []),
    `Due date: ${day(inv.dueOn)}`,
    `Invoice amount: ${formatINR(leftInr({ ...inv, paidPaise: 0 }))}`,
    ...(inv.paidPaise ? [`Received so far: ${formatINR(leftInr({ ...inv, amountPaise: inv.paidPaise, paidPaise: 0 }))}`] : []),
    `Principal outstanding: ${formatINR(principalInr)}`,
    ...(interest.on
      ? [
          "",
          `Payment deadline under section 15 of the MSMED Act, 2006: ${day(interest.deadline)} (${interest.deadlineWhy})`,
          `Interest under section 16: three times the RBI bank rate (3 x ${interest.bankRatePct}% = ${interest.interest.ratePct}% a year now), compounded monthly from ${day(interest.interest.from)}`,
          `Interest up to ${day(asOf)} (${interest.interest.days} days): ${formatINR(interest.interest.interestPaise / 100)}`,
          `Principal and interest: ${formatINR(interest.totalInr)}`,
          INTEREST_LABEL,
        ]
      : []),
    "",
    "Please pay the principal outstanding, or reply with the reason if you do not agree with this bill. We would like to settle this together.",
    ...(inv.payUrl ? [`Payment link: ${inv.payUrl}`] : []),
    "",
    "Regards,",
    business,
  ];
  return { bill, principalInr, interest, text: lines.join("\n") };
}
