/**
 * Compare reply models on the 150 held-out replies, through the app's own code.
 *
 *   npm run eval:replies                              the rules and the language model Bahi uses now
 *   npm run eval:replies -- --small <url> <model> <name> [--price <in> <out>]
 *        any OpenAI-compatible server, e.g. the untrained and the trained small model:
 *        npm run eval:replies -- --small http://localhost:8080/v1 bahi-reply trained
 *        A key, when the server wants one, comes from EVAL_MODEL_KEY. Prices are US$ per million tokens.
 *
 *   npm run eval:replies -- --model <id> --batch 25 [--pace 13] [--price <in> <out>]
 *        asks many replies per request, for a free Gemini key (20 requests a day per model). The time
 *        is then measured on 5 single requests. --pace waits that many seconds before each request.
 *
 *   npm run eval:replies -- --report   write ml/RESULTS.md again from ml/results.json
 *
 * checked_label in ml/data/holdout.csv wins over the generated label. Each run replaces that model's
 * entry in ml/results.json and rewrites ml/RESULTS.md. Poor scores are saved like good ones. A run the model
 * did not finish (quota, network) is not a score, so it is not saved.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import Papa from "papaparse";
import { loadLocalEnv } from "../scripts/lib/env";
import { REPLY_LABELS, type ReplyClassifier, type ReplyLabel } from "../src/lib/collect/labels";

loadLocalEnv();
if (existsSync(".env") && !process.env.GEMINI_API_KEY) process.loadEnvFile(".env");
process.env.SWYTCH_MODE = "mock";
process.env.LIVE_GUEST = "0";

interface Row { id: string; text: string; language: string; label: ReplyLabel; checked_label: string }
interface Result {
  model: string;
  at: string;
  checkedByHand: number;
  total: number;
  answered: number;
  /** "one at a time", as the app asks, or "25 per request" to fit a free quota. */
  asked: string;
  accuracy: number;
  /** Right among the answers sure enough to act on (0.75), and how many those are. */
  confident: { share: number; accuracy: number };
  perLabel: Record<ReplyLabel, { precision: number; recall: number; f1: number }>;
  perLanguage: Record<string, number>;
  medianMs: number;
  p95Ms: number;
  usdPer1000: number | null;
  wrong: { id: string; want: string; got: string | null }[];
}

const RESULTS = "ml/results.json";
const arg = (name: string, n = 1) => (process.argv.indexOf(name) < 0 ? null : process.argv.slice(process.argv.indexOf(name) + 1, process.argv.indexOf(name) + 1 + n));
const round = (x: number, d = 3) => Number(x.toFixed(d));

async function run(name: string, rows: Row[], c: ReplyClassifier, opts: { parallel: number; cost: () => number | null; asked?: string; times?: number[] }): Promise<Result> {
  const got: { row: Row; label: ReplyLabel | null; confidence: number; ms: number }[] = [];
  const queue = [...rows];
  let failures = 0;
  await Promise.all(
    Array.from({ length: opts.parallel }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        const started = performance.now();
        const read = failures > 12 ? null : await c.classify(row.text).catch((e: unknown) => (failures++, console.error(`${row!.id}: ${e instanceof Error ? e.message.slice(0, 160) : e}`), null));
        got.push({ row, label: read?.label ?? null, confidence: read?.confidence ?? 0, ms: performance.now() - started });
        if (got.length % 30 === 0) console.log(`${name}: ${got.length}/${rows.length}`);
      }
    }),
  );
  const want = (r: Row) => (r.checked_label || r.label) as ReplyLabel;
  const right = got.filter((g) => g.label === want(g.row));
  const answered = got.filter((g) => g.label);
  const sure = answered.filter((g) => g.confidence >= 0.75);
  const ms = (opts.times ?? answered.map((g) => g.ms)).sort((a, b) => a - b);
  const cost = opts.cost();
  return {
    model: name,
    at: new Date().toISOString(),
    checkedByHand: rows.filter((r) => r.checked_label).length,
    total: rows.length,
    answered: answered.length,
    asked: opts.asked ?? "one at a time",
    accuracy: round(right.length / rows.length),
    confident: { share: round(sure.length / rows.length), accuracy: round(sure.filter((g) => g.label === want(g.row)).length / Math.max(1, sure.length)) },
    perLabel: Object.fromEntries(
      REPLY_LABELS.map((l) => {
        const hit = right.filter((g) => g.label === l).length;
        const precision = hit / Math.max(1, got.filter((g) => g.label === l).length);
        const recall = hit / Math.max(1, rows.filter((r) => want(r) === l).length);
        return [l, { precision: round(precision), recall: round(recall), f1: round((2 * precision * recall) / Math.max(1e-9, precision + recall)) }];
      }),
    ) as Result["perLabel"],
    perLanguage: Object.fromEntries([...new Set(rows.map((r) => r.language))].map((l) => [l, round(right.filter((g) => g.row.language === l).length / rows.filter((r) => r.language === l).length)])),
    medianMs: Math.round(ms[Math.floor(ms.length / 2)] ?? 0),
    p95Ms: Math.round(ms[Math.floor(ms.length * 0.95)] ?? 0),
    usdPer1000: cost === null ? null : round((cost / Math.max(1, answered.length)) * 1000, 4),
    wrong: got.filter((g) => g.label !== want(g.row)).map((g) => ({ id: g.row.id, want: want(g.row), got: g.label })).sort((a, b) => a.id.localeCompare(b.id)),
  };
}

const pace = Number(arg("--pace")?.[0] ?? 0) * 1000;
const wait = () => new Promise((r) => setTimeout(r, pace));

/** Adds up tokens as the provider reports them. */
function metered(model: LanguageModelV4, used: { in: number; out: number }): LanguageModelV4 {
  return new Proxy(model, {
    get(target, key) {
      if (key !== "doGenerate") return Reflect.get(target, key) as unknown;
      return async (o: Parameters<LanguageModelV4["doGenerate"]>[0]) => {
        const r = await target.doGenerate(o);
        used.in += r.usage.inputTokens.total ?? 0;
        used.out += r.usage.outputTokens.total ?? 0;
        return r;
      };
    },
  });
}

/** The app's own instructions, many replies at once. */
async function inBatches(model: LanguageModelV4, rows: Row[], size: number): Promise<Map<string, { label: ReplyLabel; confidence: number }>> {
  const { generateText, Output } = await import("ai");
  const { z } = await import("zod");
  const { REPLY_PROMPT } = await import("../src/lib/collect/classify");
  const { wrapUntrusted } = await import("../src/lib/agent/untrusted");
  const { AGENT_PROVIDER_OPTIONS } = await import("../src/lib/agent/model");
  // Kept between runs: when a daily quota runs out halfway, the next run asks only for the rest.
  const file = `.tmp/answers-${model.modelId.replace(/\W+/g, "-")}.json`;
  const out = new Map<string, { label: ReplyLabel; confidence: number }>(existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as [string, { label: ReplyLabel; confidence: number }][]) : []);
  rows = rows.filter((r) => !out.has(r.text));
  for (let i = 0; i < rows.length; i += size) {
    const part = rows.slice(i, i + size);
    await wait();
    const { output } = await generateText({
      model,
      instructions: `${REPLY_PROMPT}\nThere are ${part.length} separate replies from different customers. Label each on its own and return one entry per id.`,
      prompt: part.map((r) => `${r.id}: ${wrapUntrusted(r.text)}`).join("\n"),
      output: Output.array({ element: z.object({ id: z.string(), label: z.enum(REPLY_LABELS), confidence: z.number().min(0).max(1) }) }),
      maxRetries: 2,
      temperature: 0,
      providerOptions: AGENT_PROVIDER_OPTIONS,
    });
    for (const o of output) {
      const row = part.find((r) => r.id === o.id);
      if (row) out.set(row.text, o);
    }
    mkdirSync(".tmp", { recursive: true });
    writeFileSync(file, JSON.stringify([...out]));
    console.log(`${out.size} answered`);
  }
  return out;
}

function report(all: Result[]): string {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const checked = all[0]?.checkedByHand ?? 0;
  return [
    "# Reply model comparison",
    "",
    `The same 150 held-out replies for every model, never used for training. Written by \`npm run eval:replies\`.`,
    checked === 150 ? "All 150 labels were checked by hand." : `**${checked} of 150 labels are checked by hand so far.** Until all are, the labels are those of the model that wrote the replies, so treat the scores as provisional.`,
    "",
    "| Model | Accuracy | Sure enough to act (0.75) | Right when sure | Median time | p95 | US$ per 1,000 | Asked |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...all.map((r) => `| ${r.model} | ${pct(r.accuracy)} | ${pct(r.confident.share)} | ${pct(r.confident.accuracy)} | ${r.medianMs} ms | ${r.p95Ms} ms | ${r.usdPer1000 ?? "not known"} | ${r.asked} |`),
    "",
    "Cost is for the way it was asked. One reply at a time costs more, because the instructions are sent each time. The small model, untrained and trained, is added with `--small` (see README.md).",
    "",
    "## F1 per label",
    "",
    `| Model | ${REPLY_LABELS.join(" | ")} |`,
    `| --- |${" --- |".repeat(REPLY_LABELS.length)}`,
    ...all.map((r) => `| ${r.model} | ${REPLY_LABELS.map((l) => r.perLabel[l].f1.toFixed(2)).join(" | ")} |`),
    "",
    "## Accuracy per language",
    "",
    "| Model | hinglish | hindi | english |",
    "| --- | --- | --- | --- |",
    ...all.map((r) => `| ${r.model} | ${["hinglish", "hindi", "english"].map((l) => pct(r.perLanguage[l] ?? 0)).join(" | ")} |`),
    "",
  ].join("\n");
}

async function main() {
  const rows = Papa.parse<Row>(readFileSync("ml/data/holdout.csv", "utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data;
  const bad = rows.filter((r) => r.checked_label && !(REPLY_LABELS as readonly string[]).includes(r.checked_label));
  if (bad.length) throw new Error(`checked_label is not a label in: ${bad.map((r) => r.id).join(", ")}`);
  const out: Result[] = [];
  const save = () => {
    const done = out.filter((r) => r.answered >= r.total * 0.97);
    for (const r of out) if (!done.includes(r)) console.error(`${r.model}: only ${r.answered} of ${r.total} answered (quota or network), so nothing was saved.`);
    const old = existsSync(RESULTS) ? (JSON.parse(readFileSync(RESULTS, "utf8")) as Result[]) : [];
    const all = [...old.filter((r) => !done.some((o) => o.model === r.model)), ...done];
    writeFileSync(RESULTS, `${JSON.stringify(all, null, 1)}\n`);
    writeFileSync("ml/RESULTS.md", report(all));
    for (const r of done) console.log(`${r.model}: ${(r.accuracy * 100).toFixed(1)}% of ${r.total}, ${r.medianMs} ms`);
  };
  const small = arg("--small", 3);
  if (process.argv.includes("--report")) {
    save();
    return;
  }
  if (small) {
    const [url, model, name] = small as [string, string, string];
    const { replyModel } = await import("../src/lib/collect/reply-model");
    const used = { in: 0, out: 0 };
    const price = arg("--price", 2)?.map(Number);
    const count = globalThis.fetch;
    globalThis.fetch = async (...a) => {
      const r = await count(...a);
      const u = ((await r.clone().json().catch(() => null)) as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | null)?.usage;
      used.in += u?.prompt_tokens ?? 0;
      used.out += u?.completion_tokens ?? 0;
      return r;
    };
    out.push(await run(name, rows, replyModel({ url, model, key: process.env.EVAL_MODEL_KEY, timeoutMs: 30_000 }), { parallel: 4, cost: () => (price ? (used.in * price[0]! + used.out * price[1]!) / 1e6 : null) }));
  } else {
    const { ruleClassifier, modelClassifier } = await import("../src/lib/collect/classify");
    const { modelCandidatesFromEnv } = await import("../src/lib/agent/model");
    out.push(await run("rules (no model)", rows, ruleClassifier, { parallel: 1, cost: () => 0 }));
    save();
    out.length = 0;
    const pick = arg("--model")?.[0];
    const c = modelCandidatesFromEnv().find((x) => !pick || x.model.modelId.includes(pick));
    if (!c) throw new Error("No model key is set, so the current model cannot be measured.");
    const used = { in: 0, out: 0 };
    const price = arg("--price", 2)?.map(Number);
    const model = metered(c.model, used);
    const cost = () => (price ? (used.in * price[0]! + used.out * price[1]!) / 1e6 : null);
    const batch = Number(arg("--batch")?.[0] ?? 0);
    if (batch > 1) {
      const times: number[] = [];
      for (const r of rows.slice(0, 5)) {
        await wait();
        const started = performance.now();
        await modelClassifier(model).classify(r.text);
        times.push(performance.now() - started);
      }
      Object.assign(used, { in: 0, out: 0 });
      const read = await inBatches(model, rows, batch);
      out.push(await run(`Bahi's prompt, ${c.model.modelId}`, rows, { name: c.name, classify: async (text) => read.get(text) ?? Promise.reject(new Error("left out of the answer")) }, { parallel: 1, cost, asked: `${batch} per request`, times }));
    } else out.push(await run(`Bahi's prompt, ${c.model.modelId}`, rows, modelClassifier(model), { parallel: 4, cost }));
    console.log("tokens per reply", Math.round(used.in / rows.length), Math.round(used.out / rows.length));
  }
  save();
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
