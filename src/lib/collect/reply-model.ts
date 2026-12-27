import "server-only";
import { z } from "zod";
import { getEnv } from "../env";
import replyPrompt from "../../../ml/prompt.json";
import { REPLY_LABELS, type ReplyClassifier, type ReplyLabel } from "./labels";

/**
 * Our own small reply model (trained in ml/), behind any OpenAI-compatible server such as vLLM or
 * llama.cpp. It answers with one label; the confidence is the probability it gave those tokens, not
 * a number it made up. Every problem, and every unsure answer, goes to the usual model instead.
 */

const TIMEOUT_MS = 4_000;
const AnswerSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string() }),
        logprobs: z.object({ content: z.array(z.object({ token: z.string(), logprob: z.number() })) }).nullish(),
      }),
    )
    .min(1),
});

export interface ReplyModelConfig {
  url: string;
  model: string;
  key?: string;
  timeoutMs?: number;
}

/** The exact text the model was trained on (ml/prompt.json is shared with the Python scripts). */
export function replyModelMessages(text: string) {
  return [{ role: "user", content: replyPrompt.template.replace("{reply}", text.replace(/\s+/g, " ").trim().slice(0, 1_000)) }];
}

export function replyModel(cfg: ReplyModelConfig): ReplyClassifier {
  return {
    name: `small:${cfg.model}`,
    async classify(text) {
      const res = await fetch(`${cfg.url.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) },
        body: JSON.stringify({ model: cfg.model, messages: replyModelMessages(text), max_tokens: 8, temperature: 0, logprobs: true, chat_template_kwargs: { enable_thinking: false } }),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`reply model answered ${res.status}`);
      const [choice] = AnswerSchema.parse(await res.json()).choices;
      const said = choice!.message.content.trim().toLowerCase();
      if (!(REPLY_LABELS as readonly string[]).includes(said)) throw new Error("reply model did not answer with a label");
      const label = said as ReplyLabel;
      const tokens = choice!.logprobs?.content.filter((t) => /[a-z_]/i.test(t.token) && !t.token.startsWith("<")) ?? [];
      return { label, confidence: tokens.length ? Math.exp(tokens.reduce((s, t) => s + t.logprob, 0)) : 0 };
    },
  };
}

/** `first`, and `usual` when it fails or is less sure than `min`. The name says who really answered. */
export function withFallback(first: ReplyClassifier, usual: ReplyClassifier, min: number): ReplyClassifier {
  return {
    name: first.name,
    async classify(text) {
      try {
        const read = await first.classify(text);
        if (read.confidence >= min) return { ...read, by: first.name };
      } catch (e) {
        console.warn(`[replies] ${first.name} did not answer, asking ${usual.name}`, e instanceof Error ? e.message : e);
      }
      return { by: usual.name, ...(await usual.classify(text)) };
    },
  };
}

export function replyModelFromEnv(): { model: ReplyClassifier; min: number } | null {
  const env = getEnv();
  if (!env.REPLY_MODEL_URL) return null;
  return { model: replyModel({ url: env.REPLY_MODEL_URL, model: env.REPLY_MODEL_NAME, key: env.REPLY_MODEL_KEY }), min: env.REPLY_MODEL_MIN };
}
