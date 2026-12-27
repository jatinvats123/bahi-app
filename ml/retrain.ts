/**
 * npm run retrain              train on the base replies plus the owners' corrections, test on the 150
 *                              held-out replies, and switch only where the new model is better
 * npm run retrain -- --dry     the same without saving or switching
 *
 * It trains the small model that runs inside Bahi (src/lib/collect/local-model.ts): no GPU, no key, about
 * a minute. Two places are decided separately:
 *   first    asked before the language model. To beat: the language model's score in ml/results.json
 *   backup   answers when no language model does. To beat: the fixed rules, measured here
 * or, when an earlier model holds the place, that model measured again here. "Better" = more right
 * answers and no fewer disputes recognised. Settings has a button to go back.
 *
 * ml/data/holdout.csv is only ever used for the test. Corrections close to a held-out reply are left out.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import Papa from "papaparse";
import { flag, loadLocalEnv, table } from "../scripts/lib/env";
import { REPLY_LABELS, type ReplyLabel } from "../src/lib/collect/labels";
import { calibrate, load, mayReplace, score, train, type Example, type Score, type Weights } from "../src/lib/collect/local-model";

loadLocalEnv();

const words = (t: string) => new Set(t.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
const close = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length / Math.max(1, new Set([...a, ...b]).size) >= 0.8;
const known = (l: string): l is ReplyLabel => (REPLY_LABELS as readonly string[]).includes(l);

async function main() {
  const { getDb } = await import("../src/lib/db/client");
  const { corrections, modelSlots, replyModels } = await import("../src/lib/db/schema");
  const { ruleClassifier } = await import("../src/lib/collect/classify");
  const { setSlot, SLOTS } = await import("../src/lib/collect/learning");
  const db = await getDb();

  const held = Papa.parse<{ text: string; label: string; checked_label: string }>(readFileSync("ml/data/holdout.csv", "utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data.map((r): Example => ({ text: r.text, label: (r.checked_label || r.label) as ReplyLabel }));
  if (held.length !== 150 || held.some((r) => !known(r.label))) throw new Error("ml/data/holdout.csv must have its 150 labelled replies.");
  const heldWords = held.map((r) => words(r.text));
  const base = readFileSync("ml/data/train.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Example);
  const fixes = (await db.select().from(corrections)).filter((c) => known(c.label) && !heldWords.some((h) => close(words(c.text), h))).map((c): Example => ({ text: c.text, label: c.label as ReplyLabel }));

  // An owner's correction is worth more than a written example, so it counts three times.
  const rows = [...base, ...fixes, ...fixes, ...fixes];
  // Every fifth base reply sets how sure the model may sound; the final model then learns from all of them.
  const aside = base.filter((_, i) => i % 5 === 0);
  const temperature = calibrate(train([...base.filter((_, i) => i % 5 !== 0), ...fixes]), aside).temperature;
  const weights: Weights = { ...train(rows), temperature };
  const candidate = score(load(weights), held);

  const rules = await Promise.all(held.map(async (r) => ({ ...r, got: (await ruleClassifier.classify(r.text)).label })));
  const said = new Map(rules.map((r) => [r.text, r.got]));
  const saved = existsSync("ml/results.json") ? (JSON.parse(readFileSync("ml/results.json", "utf8")) as { model: string; accuracy: number; perLabel: Record<string, { recall: number }> }[]) : [];
  const llm = saved.filter((r) => r.model.startsWith("Bahi's prompt")).sort((a, b) => b.accuracy - a.accuracy)[0];
  const toBeat: Record<"first" | "backup", { name: string; score: Score } | null> = {
    first: llm ? { name: llm.model, score: { accuracy: llm.accuracy, disputeAccuracy: llm.perLabel.dispute!.recall } } : null,
    backup: { name: "fixed rules", score: score((t) => ({ label: said.get(t)! }), held) },
  };
  const slots = await db.select().from(modelSlots);
  for (const slot of SLOTS) {
    const id = slots.find((s) => s.slot === slot)?.active;
    const [m] = id ? await db.select().from(replyModels).where(eq(replyModels.id, id)) : [];
    if (m) toBeat[slot] = { name: m.id, score: score(load(m.weights as Weights), held) };
  }

  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const id = `rm_${new Date().toISOString().slice(0, 10).replaceAll("-", "")}_${randomBytes(3).toString("hex")}`;
  const wins = SLOTS.filter((s) => toBeat[s] && mayReplace(candidate, toBeat[s].score));
  console.log(`Trained on ${base.length} replies and ${fixes.length} correction(s).\n`);
  console.log(table([["place", "model", "right (of 150)", "disputes found", "result"], ["", `new: ${id}`, pct(candidate.accuracy), pct(candidate.disputeAccuracy), ""], ...SLOTS.map((s) => (toBeat[s] ? [s, toBeat[s].name, pct(toBeat[s].score.accuracy), pct(toBeat[s].score.disputeAccuracy), wins.includes(s) ? "SWITCH to the new one" : "stays"] : [s, "not measured yet", "", "", "stays"]))]));
  if (flag("dry")) return;
  await db.insert(replyModels).values({ id, trainedOn: base.length, corrections: fixes.length, ...candidate, weights });
  for (const s of wins) await setSlot(db, s, id);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
