import "server-only";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { alertStoppedCall } from "../guardrails/alerts";
import { PII_CHECK_ID, piiProblem } from "../guardrails/pii";
import type { ExecError } from "../swytch/errors";
import { execTool, type ExecInput } from "../swytch/runtime";
import { TOOLS, type ToolKey } from "../swytch/tools";
import { failure, success, type Outcome } from "./result";
import type { CallCtx } from "./types";

export interface LiveCallOpts {
  ctx?: CallCtx;
  /** Timeline line for this call; keep it free of secrets. */
  summary?: string;
  what?: string;
  /** Provider-level failure hidden in a 200 response (checked before the schema). */
  check?: (data: unknown) => ExecError | null;
}

/** Bahi's own block, shown in the timeline like any other. No CLI ran, so there is no exit code. */
export async function blockedText(key: ToolKey, message: string, ctx?: CallCtx, policyId = PII_CHECK_ID): Promise<ExecError> {
  const def = TOOLS[key];
  const callId = ctx?.callId ?? `c_${randomUUID().slice(0, 8)}`;
  ctx?.onEvent?.({ type: "tool_call", callId, integration: def.integration, tool: def.id, inputSummary: "" });
  ctx?.onEvent?.({ type: "policy", callId, decision: "blocked", policyId, message });
  ctx?.onEvent?.({ type: "tool_result", callId, ok: false, summary: "Rok diya gaya: policy.", ms: 0, retries: 0 });
  const error: ExecError = { kind: "policy_blocked", policyId, message };
  await alertStoppedCall(def.id, error);
  return error;
}

/**
 * One Swytchcode call from a live adapter: execTool, then zod-parse the response.
 * Checks run inside the runtime, so a bad response is reported as a failed
 * tool_result in the timeline, not as a success.
 */
export async function liveCall<S extends z.ZodType>(key: ToolKey, input: ExecInput, schema: S, opts: LiveCallOpts = {}): Promise<Outcome<z.infer<S>>> {
  const def = TOOLS[key];
  const what = opts.what ?? def.id;
  // PAN and Aadhaar: no Swytchcode rule covers them. Emails are checked before they are encoded (gmail/live.ts).
  const unsafe = def.mutating && def.integration !== "gmail" ? piiProblem(input.body) : null;
  if (unsafe) return failure(await blockedText(key, unsafe, opts.ctx));
  let parsed: z.infer<S> | undefined;
  const r = await execTool(def.id, input, {
    onEvent: opts.ctx?.onEvent,
    callId: opts.ctx?.callId,
    inputSummary: opts.summary,
    validate: (data) => {
      const early = opts.check?.(data);
      if (early) return early;
      const p = schema.safeParse(data);
      if (!p.success) {
        const issue = p.error.issues[0];
        return { kind: "provider", message: `Unexpected ${what} response${issue ? ` (${issue.path.join(".") || "root"}: ${issue.message})` : ""}` };
      }
      parsed = p.data;
      return null;
    },
  });
  if (!r.ok) return failure(r.error, r.ms);
  return success(parsed as z.infer<S>, r.ms);
}
