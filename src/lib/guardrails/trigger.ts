import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The words that started the work going on right now (a command, an email, a chat message, an attack on
 * /attack). It travels with the async call like the shop does, so a stopped call deep in an adapter can
 * tell the owner what set it off (alerts.ts).
 */
interface Trigger {
  source: string;
  text: string;
  /** The signed-in owner's own words. Everything else could be written by anyone. */
  fromOwner: boolean;
}
interface Work {
  trigger: Trigger | null;
  /** Bahi is writing to the owner about a stopped attempt: the emergency stop lets it pass, and it raises no alert itself. */
  tellingOwner: boolean;
  /** Alerts written during this work. */
  alerts: string[];
}

/** One per process, like the shop in src/lib/tenant.ts. */
const KEY = Symbol.for("bahi.trigger");
type Shared = typeof globalThis & { [KEY]?: AsyncLocalStorage<Work> };
const storage = ((globalThis as Shared)[KEY] ??= new AsyncLocalStorage<Work>());

export function withTrigger<T>(trigger: Trigger, fn: () => Promise<T>): Promise<T> {
  return storage.run({ trigger: { ...trigger }, tellingOwner: false, alerts: [] }, fn);
}

/** The assistant read something that tries to steer it. What it does next may come from there, so both are named. */
export function alsoRead(source: string, text: string): void {
  const t = storage.getStore()?.trigger;
  if (!t) return;
  t.text = `${t.text}\n[${source}, read during this work] ${text}`;
  t.fromOwner = false;
}

export const currentTrigger = (): Trigger | null => storage.getStore()?.trigger ?? null;

export const noteAlert = (id: string): void => void storage.getStore()?.alerts.push(id);
export const alertsRaised = (): string[] => [...(storage.getStore()?.alerts ?? [])];

/** Only deliverAlerts() uses this. The address is the shop's own, never one a caller names. */
export function whileTellingOwner<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run({ trigger: null, tellingOwner: true, alerts: [] }, fn);
}
export const isTellingOwner = (): boolean => storage.getStore()?.tellingOwner ?? false;
