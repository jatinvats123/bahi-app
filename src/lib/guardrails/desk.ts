import "server-only";
import type { RunEventDraft } from "../events";
import { formatINR } from "../format";
import type { CallCtx, SlackAdapter } from "../integrations/types";
import { isConnected } from "../store/connections";
import type { ApprovalRecord, ApprovalStore } from "./approvals";

/**
 * The approval flow for one held call, shared by live and mock mode:
 * create the approval, show it (approval pending event with the card details), notify
 * Slack #approvals through Swytchcode, wait with heartbeats, then emit the decision.
 *
 * The Swytchcode approval-stamp policy blocked the call; the owner decides on the Bahi dashboard
 * (or `npm run approve`). With APPROVAL_MODE=native this desk is not used: Swytchcode holds and
 * later runs the call itself, and a job looks for the result (src/lib/jobs.ts, native.check).
 */

export interface HoldRequest {
  callId: string;
  runId: string | null;
  policyId: string;
  tool: string;
  client: string;
  amountInr: number;
  description: string;
  invoiceId: string;
}

export interface DeskDeps {
  emit: (event: RunEventDraft) => void;
  slack: SlackAdapter;
  store: ApprovalStore;
  timeoutMs: number;
  /** Slack channel name without #. */
  channel: string;
  /** Where the owner approves, e.g. http://localhost:3000. */
  dashboardUrl: string;
  signal?: AbortSignal;
  /** Plain-language line for what runs if approved (swy exec --explain), best effort. */
  explain?: () => Promise<string | null>;
  /** Ask the owner somewhere else too (WhatsApp). Returns a line for the timeline when it did not work. */
  askOwner?: (record: ApprovalRecord) => Promise<string | null>;
  heartbeatMs?: number;
  pollMs?: number;
}

export function approvalSlackText(r: Pick<ApprovalRecord, "id" | "client" | "amountInr" | "description" | "policyId">, dashboardUrl: string, businessName?: string): string {
  const lines = [
    `Approval chahiye${businessName ? ` (${businessName})` : ""}: ${r.client} ke liye ${formatINR(r.amountInr)} ka invoice (${r.description}).`,
    `Swytchcode policy \`${r.policyId}\` ne ise bahar jaane se pehle rok rakha hai.`,
    `Approve ya mana karein: ${dashboardUrl}/?approval=${r.id}`,
  ];
  return lines.join("\n");
}

const WAIT_LABEL = "approval";

export async function holdForApproval(req: HoldRequest, deps: DeskDeps, businessName?: string): Promise<ApprovalRecord | null> {
  const { emit, store } = deps;
  const channel = `#${deps.channel}`;
  const explain = deps.explain ? await Promise.race([deps.explain().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 8_000))]) : null;

  const record = await store.create({
    runId: req.runId,
    callId: req.callId,
    via: "bahi",
    policyId: req.policyId,
    tool: req.tool,
    client: req.client,
    amountInr: req.amountInr,
    description: req.description,
    channel,
    explain,
    timeoutMs: deps.timeoutMs,
    invoiceId: req.invoiceId,
  });

  emit({
    type: "approval",
    callId: req.callId,
    status: "pending",
    channel,
    approvalId: record.id,
    via: "bahi",
    policyId: req.policyId,
    client: req.client,
    amountInr: req.amountInr,
    description: req.description,
    ...(explain ? { explain } : {}),
    expiresAt: record.expiresAt,
  });

  // Notify the approvers. A Slack failure does not cancel the approval: the dashboard still works.
  const ctx: CallCtx = { onEvent: emit };
  const posted = (await isConnected("slack")) ? await deps.slack.postApproval(approvalSlackText(record, deps.dashboardUrl, businessName), ctx) : null;
  if (posted && !posted.ok) emit({ type: "thinking", text: `Slack #${deps.channel} mein approval ka message nahi gaya (${posted.error.message}). Dashboard se approve kar sakte hain.` });

  const missed = deps.askOwner ? await deps.askOwner(record).catch((e: unknown) => (console.error("[desk] WhatsApp approval failed", e), "WhatsApp par approval nahi bhej paaye. Yahin par approve karein.")) : null;
  if (missed) emit({ type: "thinking", text: missed });

  const final = await store.waitForDecision(record.id, {
    signal: deps.signal,
    pollMs: deps.pollMs,
    tickMs: deps.heartbeatMs ?? 10_000,
    onTick: (waitedSec) => emit({ type: "heartbeat", waitingFor: WAIT_LABEL, waitedSec }),
  });

  const status = final?.status ?? "expired";
  if (status === "pending") return final;
  emit({
    type: "approval",
    callId: req.callId,
    status,
    channel,
    approvalId: record.id,
    ...(final?.by ? { by: final.by } : {}),
  });
  return final ?? { ...record, status: "expired", decidedAt: new Date().toISOString() };
}
