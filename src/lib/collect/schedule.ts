/**
 * When a reminder may go out, and which one. Pure module.
 * The sending hours live here and not in a Swytchcode policy, so visitors in other time zones
 * can still try the demo.
 */

export const STAGES = ["polite", "firm", "final", "notice"] as const;
export type Stage = (typeof STAGES)[number];
/** Everything Bahi sends about one invoice. */
export type ReminderKind = Stage | "followup" | "manual" | "plan";
export type StageDays = Record<Stage, number>;

/** Days after the due date. The owner can change these in Settings. */
export const DEFAULT_STAGE_DAYS: StageDays = { polite: 1, firm: 7, final: 15, notice: 30 };
/** These never go out without the owner's yes. */
export const NEEDS_OWNER: ReadonlySet<ReminderKind> = new Set<ReminderKind>(["final", "notice"]);
/** Never two reminders closer than this, whatever the owner's timing says. */
const MIN_GAP_DAYS = 2;

const OPEN_HOUR = 9;
const CLOSE_HOUR = 19;
const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/** India has no daylight saving, so IST is a fixed shift; read the result with the UTC getters. */
function toIst(d: Date): Date {
  return new Date(d.getTime() + IST_MS);
}

export function dayKey(d: Date): string {
  return toIst(d).toISOString().slice(0, 10);
}

export function addDays(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** 0 = Sunday. */
export function weekday(key: string): number {
  return new Date(`${key}T00:00:00Z`).getUTCDay();
}

export function istAt(key: string, hour: number): Date {
  return new Date(Date.parse(`${key}T00:00:00Z`) + hour * 3_600_000 - IST_MS);
}

/** 09:00 to 19:00 IST, Monday to Saturday. */
export function inSendWindow(now: Date): boolean {
  const t = toIst(now);
  return t.getUTCDay() !== 0 && t.getUTCHours() >= OPEN_HOUR && t.getUTCHours() < CLOSE_HOUR;
}

/** `now` inside the window, else the next 09:00 on a working day. */
export function nextSendTime(now: Date): Date {
  if (inSendWindow(now)) return now;
  let key = dayKey(now);
  if (toIst(now).getUTCHours() >= OPEN_HOUR) key = addDays(key, 1);
  if (weekday(key) === 0) key = addDays(key, 1);
  return istAt(key, OPEN_HOUR);
}

/** Invoice + stage + date: the same reminder can be queued only once. */
export function reminderKey(invoiceId: string, kind: ReminderKind, day: string): string {
  return `remind:${invoiceId}:${kind}:${day}`;
}

export function parseStageDays(v: unknown): StageDays {
  const d = v as Partial<Record<Stage, unknown>> | null;
  if (!d || typeof d !== "object") return DEFAULT_STAGE_DAYS;
  const n = STAGES.map((s) => Number(d[s]));
  const ok = n.every((x, i) => Number.isInteger(x) && x >= 1 && x <= 180 && (i === 0 || x > n[i - 1]!));
  return ok ? (Object.fromEntries(STAGES.map((s, i) => [s, n[i]!])) as StageDays) : DEFAULT_STAGE_DAYS;
}

/**
 * The stage due on `day`, or null. Stages go in order, one at a time: a bill that is already
 * 40 days late still starts with the polite one.
 */
export function nextStage(inv: { stage: Stage | null; dueOn: string; lastReminderOn: string | null }, day: string, days: StageDays): Stage | null {
  const i = inv.stage ? STAGES.indexOf(inv.stage) + 1 : 0;
  const stage = STAGES[i];
  if (!stage || dayDiff(inv.dueOn, day) < days[stage]) return null;
  const gap = i === 0 ? MIN_GAP_DAYS : Math.max(MIN_GAP_DAYS, days[stage] - days[STAGES[i - 1]!]);
  if (inv.lastReminderOn && dayDiff(inv.lastReminderOn, day) < gap) return null;
  return stage;
}
