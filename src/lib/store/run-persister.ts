import "server-only";
import type { RunEvent } from "../events";
import { recordFromEvents, type RunRecord } from "../run-record";
import { saveRun } from "./runs";

/**
 * Saves a live run while it streams, at most once a second, one save after another. flush() writes
 * the final state and never throws.
 */
export function createRunPersister(opts: { save?: (record: RunRecord) => Promise<void>; intervalMs?: number } = {}) {
  const store = opts.save ?? saveRun;
  const intervalMs = opts.intervalMs ?? 1_000;
  const events: RunEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const save = () => {
    timer = null;
    const record = recordFromEvents(events);
    if (!record) return chain;
    chain = chain.then(() => store(record)).catch((e: unknown) => console.error("[runs] could not save run", e));
    return chain;
  };

  return {
    add(event: RunEvent) {
      events.push(event);
      // First event saves at once so the run appears on /activity immediately.
      if (events.length === 1) void save();
      else timer ??= setTimeout(() => void save(), intervalMs);
    },
    async flush(): Promise<void> {
      if (timer) clearTimeout(timer);
      await save();
    },
  };
}
