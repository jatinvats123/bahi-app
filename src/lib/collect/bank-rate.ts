/**
 * RBI Bank Rate, per cent a year, by the date it took effect. MSMED Act interest is three times this.
 * Add a line at the end when the RBI changes it; the owner is then asked to confirm again before any
 * interest is shown. Checked 27 Dec 2026 against press reports of each policy, not the RBI's own
 * release. Jatin confirmed 6.25% on 27 Dec 2026. For the next change, compare with https://www.rbi.org.in (Current Rates > Bank Rate).
 */
export const BANK_RATES: readonly { from: string; pct: number }[] = [
  { from: "2023-02-08", pct: 6.75 },
  { from: "2025-02-07", pct: 6.5 },
  { from: "2025-04-09", pct: 6.25 },
  { from: "2025-06-06", pct: 5.75 },
  { from: "2025-12-05", pct: 5.5 },
  { from: "2026-10-07", pct: 5.75 },
  { from: "2026-12-04", pct: 6.25 },
];

export function bankRateOn(day: string, rates = BANK_RATES): number {
  return (rates.filter((r) => r.from <= day).at(-1) ?? rates[0]!).pct;
}

/** What the owner confirms, e.g. "2026-12-04:6.25". Changes whenever the table gets a new line. */
export function bankRateVersion(rates = BANK_RATES): string {
  const last = rates.at(-1)!;
  return `${last.from}:${last.pct}`;
}
