import "server-only";
import { toNdjsonLine, type RunEvent } from "./events";
import { getRunBus } from "./store/run-bus";
import { createRunPersister } from "./store/run-persister";

type Execute = (onEvent: (event: RunEvent) => void, signal: AbortSignal) => Promise<unknown>;

/** Stream a run as NDJSON, publish it on the run bus (reattach, stop) and optionally persist it. */
export function streamRun(runId: string, execute: Execute, persist: boolean): Response {
  const abort = new AbortController();
  const bus = getRunBus();
  bus.start(runId, abort);
  const persister = persist ? createRunPersister() : null;
  const encoder = new TextEncoder();
  let open = true;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      void execute((event) => {
        persister?.add(event);
        bus.publish(runId, event);
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(toNdjsonLine(event)));
        } catch {
          open = false;
        }
      }, abort.signal)
        .catch((e: unknown) => console.error("[runs] run crashed", e))
        .finally(async () => {
          await persister?.flush();
          bus.finish(runId);
          if (open) {
            open = false;
            try {
              controller.close();
            } catch {
              // already closed by the client
            }
          }
        });
    },
    cancel() {
      // The browser went away: stop streaming, keep the run (reattach with ?tail=1).
      open = false;
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      "x-run-id": runId,
    },
  });
}
