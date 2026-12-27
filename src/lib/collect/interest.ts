import { bankRateOn, BANK_RATES } from "./bank-rate";
import { addDays, dayDiff } from "./schedule";

/**
 * Late-payment interest under the MSMED Act, 2006 (sections 15 and 16). An estimate, not advice.
 * Pure module.
 */

export const INTEREST_LABEL = "Estimate. Check with your CA.";
export const MAX_AGREED_DAYS = 45;
export const NO_AGREEMENT_DAYS = 15;

/** The agreed date, at most 45 days after acceptance; 15 days when nothing was agreed. */
export function msmeDeadline(acceptedOn: string, agreedOn: string | null): string {
  if (!agreedOn) return addDays(acceptedOn, NO_AGREEMENT_DAYS);
  const cap = addDays(acceptedOn, MAX_AGREED_DAYS);
  return agreedOn < cap ? agreedOn : cap;
}

/** Same day of the month `n` months later, or that month's last day. */
function addMonths(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

export interface InterestResult {
  interestPaise: number;
  /** First day that earns interest: the day after the deadline. */
  from: string;
  days: number;
  /** Yearly rate in force on the last day (three times the bank rate). */
  ratePct: number;
}

/**
 * Three times the bank rate, compounded with monthly rests from the day after the deadline up to
 * and including `asOf`. A full month at a steady rate earns exactly rate/12; a part month is
 * counted by days. The rate and any payment take effect on their own day; a payment lowers the
 * principal first.
 */
export function msmeInterest(input: { principalPaise: number; deadline: string; asOf: string; payments?: { on: string; amountPaise: number }[]; rates?: typeof BANK_RATES }): InterestResult {
  const from = addDays(input.deadline, 1);
  const rates = input.rates ?? BANK_RATES;
  const pay = new Map<string, number>();
  let principal = input.principalPaise;
  for (const p of input.payments ?? []) {
    if (p.on < from) principal -= p.amountPaise;
    else pay.set(p.on, (pay.get(p.on) ?? 0) + p.amountPaise);
  }
  const days = Math.max(0, dayDiff(from, input.asOf) + 1);
  let compounded = 0;
  let accrued = 0;
  let month = 0;
  let rest = addMonths(from, 1);
  let inMonth = dayDiff(from, rest);
  for (let i = 0, day = from; i < days && principal > 0; i++, day = addDays(day, 1)) {
    if (day === rest) {
      compounded += accrued;
      accrued = 0;
      month++;
      rest = addMonths(from, month + 1);
      inMonth = dayDiff(day, rest);
    }
    principal -= pay.get(day) ?? 0;
    if (principal <= 0) break;
    accrued += ((principal + compounded) * (3 * bankRateOn(day, rates))) / 100 / 12 / inMonth;
  }
  return { interestPaise: Math.round(compounded + accrued), from, days, ratePct: 3 * bankRateOn(input.asOf, rates) };
}
