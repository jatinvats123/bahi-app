/**
 * Money limits a shop's owner may change, and the most they may choose. Pure data: the forms,
 * the server checks and the policy builder all read it.
 */
export const LIMITS = {
  /** Links and invoices above this wait for the owner. */
  approvalInr: { min: 1_000, max: 2_00_000 },
  /** Refunds above this are always blocked. The daily refund cap (policies.ts) is ₹25,000. */
  refundInr: { min: 100, max: 25_000 },
} as const;
export type LimitKey = keyof typeof LIMITS;

export function withinLimits(key: LimitKey, inr: number): boolean {
  return Number.isInteger(inr) && inr >= LIMITS[key].min && inr <= LIMITS[key].max;
}
