import { addDays } from "./schedule";

export type PlanPart = { dueOn: string; amountPaise: number };

/** Two parts up to 20,000 rupees, three above, 15 days apart, first one in 3 days. */
export function suggestPlan(leftPaise: number, today: string): PlanPart[] {
  const n = leftPaise > 20_000_00 ? 3 : 2;
  const each = Math.floor(leftPaise / n / 10_000) * 10_000 || Math.floor(leftPaise / n);
  return Array.from({ length: n }, (_, i) => ({ dueOn: addDays(today, 3 + 15 * i), amountPaise: i < n - 1 ? each : leftPaise - each * (n - 1) }));
}
