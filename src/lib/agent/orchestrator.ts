import "server-only";
import { randomUUID } from "node:crypto";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { generateText, hasToolCall, isStepCount } from "ai";
import type { Db } from "../db/client";
import { listClients } from "../store/customers";
import { withTrigger } from "../guardrails/trigger";
import { getEnv } from "../env";
import { niyamFromEnv } from "../gst/niyam";
import type { RunEvent, RunEventDraft } from "../events";
import { getApprovalStore } from "../guardrails/approvals";
import { forOwner } from "../i18n/owner";
import { explainLive } from "../guardrails/live";
import { getIntegrations } from "../integrations";
import type { Integrations } from "../integrations/types";
import { currentShop, tenantDb } from "../tenant";
import { AGENT_PROVIDER_OPTIONS, AllModelsFailedError, createFallbackModel, modelCandidatesFromEnv, type FallbackModel } from "./model";
import { buildSystemPrompt, MAX_SPEAK_WORDS, MAX_STEPS } from "./prompt";
import { createAgentTools, createRunState, type AgentRunState, type AgentToolName, type ApprovalDeps } from "./tools";

/**
 * Runs one owner command end to end: stamps and streams RunEvents, runs the
 * AI SDK tool loop (bounded at MAX_STEPS) with model fallback, and always ends the
 * run with speak + final, or a plain-language error.
 */

export interface RunRequest {
  text: string;
  source: "text" | "voice";
  /** Who gave the order. Staff cannot refund or mark money received. */
  by: "owner" | "staff";
}

export interface RunOptions {
  /** Called for every stamped event, in seq order. */
  onEvent?: (event: RunEvent) => void;
  /** Owner pressed stop, or the browser went away. */
  signal?: AbortSignal;
  runId?: string;
  integrations?: Integrations;
  /** Tests pass their own; otherwise the app database. */
  db?: Db;
  now?: () => Date;
  /** Tests inject a model; otherwise Gemini -> backup key -> Groq from env. */
  model?: LanguageModelV4;
  /** Whole-run budget. Defaults to RUN_TIMEOUT_MS plus the approval window. */
  totalTimeoutMs?: number;
  /** Approval desk wiring; defaults to the app store and env. Tests pass their own. */
  approvals?: ApprovalDeps;
}

export interface RunResult {
  runId: string;
  events: RunEvent[];
  /** Agent tool names in call order (the eval asserts on this). */
  toolSequence: AgentToolName[];
  /** Agent tool calls with the model's inputs, in call order. */
  toolCalls: { name: AgentToolName; input: unknown }[];
  /** What each agent tool returned to the model (scenario checks read real ids from here). */
  toolResults: { name: AgentToolName; output: unknown }[];
  reply: string | null;
  model: string | null;
}

export const RUN_TIMEOUT_MS = 180_000;

export function newRunId(): string {
  return `run_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
}

/** At most `max` words; trailing punctuation kept tidy. */
export function clampWords(text: string, max = MAX_SPEAK_WORDS): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length <= max) return words.join(" ");
  return `${words.slice(0, max).join(" ").replace(/[,;:]+$/, "")}.`;
}

/**
 * When a model ends the loop without final_answer (or text), say what actually happened,
 * built only from tool results, instead of pretending nothing was done.
 */
export function summaryFromState(state: AgentRunState): string | null {
  const parts = [...state.facts, ...state.moneyActions];
  if (state.blocked) parts.push(`stopped by a rule (${state.blocked.policyId})`);
  if (state.approvalStopped) parts.push(`${state.approvalStopped.client}: the invoice ${state.approvalStopped.status === "denied" ? "was not approved" : "expired without approval"}`);
  if (state.alerts.size) parts.push(`${state.alerts.size} Slack alert sent`);
  if (state.slackUpdates) parts.push("team told in Slack");
  return parts.length ? `Done: ${parts.join("; ")}.` : null;
}

/** A model that forgets the final_answer tool writes both fields as text: "...\nSpeak: ...". Only the reply is for the screen. */
export const cleanReply = (text: string): string => text.replace(/^[\s*_]*reply[\s*_]*:[\s*_]*/i, "").replace(/\n[\s*_]*speak[\s*_]*:[\s\S]*$/i, "").trim();

/** A small backup model sometimes ends with only a name. That says nothing, so what really happened is better. */
const saysNothing = (text: string): boolean => text.trim().split(/\s+/).filter(Boolean).length < 4;

function firstSentence(text: string): string {
  return text.split(/(?<=[.!?।])\s+|\n/)[0] ?? text;
}

/** Runs for the current shop (src/lib/tenant.ts). A call stopped on the way is told to the owner together with this command. */
export function runAgent(req: RunRequest, opts: RunOptions = {}): Promise<RunResult> {
  const fromOwner = req.by === "owner";
  return withTrigger({ source: fromOwner ? "A command from the owner's login" : "A command from a staff login", text: req.text, fromOwner }, () => run(req, opts));
}

async function run(req: RunRequest, opts: RunOptions): Promise<RunResult> {
  const env = getEnv();
  const shop = currentShop();
  const integrations = opts.integrations ?? getIntegrations();
  const now = opts.now ?? (() => new Date());
  const runId = opts.runId ?? newRunId();
  const events: RunEvent[] = [];
  let seq = 0;

  const emit = (draft: RunEventDraft) => {
    seq += 1;
    const event = { ...draft, runId, seq, ts: now().toISOString() } as RunEvent;
    events.push(event);
    try {
      opts.onEvent?.(event);
    } catch (e) {
      console.warn("[agent] onEvent listener failed", e);
    }
  };

  const text = req.text.trim().slice(0, 1000);
  emit({ type: "run_started", command: text, inputMode: req.source, mode: integrations.mode });

  const toolSequence: AgentToolName[] = [];
  const toolCalls: RunResult["toolCalls"] = [];
  const toolResults: RunResult["toolResults"] = [];
  const done = (reply: string | null, model: string | null): RunResult => ({ runId, events, toolSequence, toolCalls, toolResults, reply, model });

  // The public demo only plays recordings (POST /api/runs), so no model or GST lookup is ever called; this is the backstop.
  if (env.DEMO_PUBLIC && !opts.model) {
    emit({ type: "error", recoverable: false, message: "Public demo mein asli agent nahi chalta, sirf recorded runs." });
    return done(null, null);
  }

  let model: LanguageModelV4 | FallbackModel;
  try {
    model =
      opts.model ??
      createFallbackModel(modelCandidatesFromEnv(), {
        // Which model answers is our business, not the owner's: log only.
        onSwitch: (s) => console.info("[agent]", s.message),
        onWait: (w) => emit({ type: "thinking", text: w.message }),
      });
  } catch {
    emit({ type: "error", recoverable: false, message: "Koi AI model set nahi hai. .env.local mein GEMINI_API_KEY ya GROQ_API_KEY daalo." });
    return done(null, null);
  }

  const db = opts.db ?? tenantDb();
  let clients;
  try {
    clients = await listClients(db);
  } catch (e) {
    console.error("[agent] database unavailable", e);
    emit({ type: "error", recoverable: false, message: "Ledger ka database nahi mila, isliye kuch nahi kiya. DATABASE_URL check karein." });
    return done(null, null);
  }

  const state = createRunState();
  const controller = new AbortController();
  const onAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal?.aborted) controller.abort(opts.signal.reason);
  else opts.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("run timeout")), opts.totalTimeoutMs ?? RUN_TIMEOUT_MS + env.APPROVAL_TIMEOUT_SEC * 1000);
  const approvals: ApprovalDeps = opts.approvals ?? {
    store: getApprovalStore(),
    timeoutMs: env.APPROVAL_TIMEOUT_SEC * 1000,
    dashboardUrl: env.BAHI_PUBLIC_URL.replace(/\/$/, ""),
    ...(integrations.mode === "live" ? { explain: explainLive } : {}),
  };

  const gst = niyamFromEnv();
  const tools = createAgentTools({
    integrations,
    db,
    emit,
    command: text,
    by: req.by,
    clients,
    config: {
      businessName: shop.name,
      approvalThresholdInr: shop.approvalThresholdInr,
      opsChannel: shop.slackOps,
      approvalsChannel: shop.slackApprovals,
    },
    now,
    signal: controller.signal,
    state,
    runId,
    approvals,
    gst,
  });

  const modelLabel = () => ("active" in model ? (model as FallbackModel).active.label : model.modelId);

  try {
    const result = await generateText({
      model,
      instructions: buildSystemPrompt({
        now: now(),
        businessName: shop.name,
        approvalThresholdInr: shop.approvalThresholdInr,
        opsChannel: shop.slackOps,
        gstLookup: gst !== null,
      }),
      prompt: text,
      tools,
      stopWhen: [isStepCount(MAX_STEPS), hasToolCall("final_answer")],
      maxRetries: 0,
      temperature: 0.2,
      abortSignal: controller.signal,
      providerOptions: AGENT_PROVIDER_OPTIONS,
      onToolExecutionStart: ({ toolCall }) => {
        toolSequence.push(toolCall.toolName as AgentToolName);
        toolCalls.push({ name: toolCall.toolName as AgentToolName, input: toolCall.input });
      },
      onToolExecutionEnd: ({ toolCall, toolOutput }) => {
        toolResults.push({ name: toolCall.toolName as AgentToolName, output: toolOutput.type === "tool-error" ? { ok: false, error: String(toolOutput.error) } : toolOutput.output });
      },
      onStepEnd: ({ text: stepText, toolCalls }) => {
        // Model narration between tool calls is shown as a quiet "thinking" line.
        const said = stepText.trim();
        if (said && toolCalls.length > 0) emit({ type: "thinking", text: said.slice(0, 280) });
      },
    });

    const own = cleanReply(state.final?.reply ?? result.text);
    const facts = summaryFromState(state);
    const reply = saysNothing(own) && facts ? facts : own;
    if (!reply) {
      emit({ type: "error", recoverable: true, message: `Kaam ${MAX_STEPS} kadam mein poora nahi hua. Jo hua woh upar likha hai; baaki dobara bolo.` });
      emit({ type: "final", summary: "Kaam adhoora raha. Upar ke kadam dekhein." });
      return done(null, modelLabel());
    }
    const spoken = reply === own ? state.final?.speak : undefined;
    const speak = clampWords(spoken && !(saysNothing(spoken) && facts) ? spoken : firstSentence(reply));
    emit({ type: "speak", text: forOwner(speak) });
    emit({ type: "final", summary: reply });
    return done(reply, modelLabel());
  } catch (err) {
    if (opts.signal?.aborted) {
      emit({ type: "error", recoverable: false, message: "Aapne run rok diya. Jo kadam ho chuke the woh upar likhe hain." });
    } else if (controller.signal.aborted) {
      emit({ type: "error", recoverable: false, message: "Run bahut der chala, isliye roka gaya. Dobara koshish karein." });
    } else if (err instanceof AllModelsFailedError || (err as { cause?: unknown })?.cause instanceof AllModelsFailedError) {
      console.error("[agent] all models failed", err);
      const partial = summaryFromState(state);
      if (partial) {
        // Tools already acted: report what really happened instead of hiding it behind an error.
        emit({ type: "error", recoverable: true, message: "AI models busy ho gaye, isliye aakhri jawab Bahi ne khud likha." });
        emit({ type: "speak", text: forOwner(clampWords(partial)) });
        emit({ type: "final", summary: partial });
        return done(partial, null);
      }
      emit({ type: "error", recoverable: false, message: "Abhi koi AI model jawab nahi de raha. Thodi der baad dobara koshish karein." });
    } else {
      console.error("[agent] run failed", err);
      emit({ type: "error", recoverable: false, message: "Kuch gadbad hui, kaam poora nahi hua. Activity page par detail hai." });
    }
    return done(null, null);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
