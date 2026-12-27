import { REPLY_LABELS, type ReplyLabel } from "./labels";

/**
 * A small reply model that runs inside Bahi: no server, no key, a few milliseconds. Softmax regression
 * over words, word pairs and letter groups, so typos and mixed Hindi and English still match. Trained by
 * ml/retrain.ts. Pure module.
 */

const BUCKETS = 1 << 14;
const LABELS = REPLY_LABELS.length;

export interface Weights {
  v: 1;
  /** Largest absolute weight; the numbers are stored as bytes from -127 to 127 of it. */
  scale: number;
  /** base64, BUCKETS rows of one byte per label. */
  data: string;
  bias: number[];
  /** Makes the stated confidence match how often the model is right. */
  temperature: number;
}
export interface Example {
  text: string;
  label: ReplyLabel;
}

function bucket(s: string): number {
  let h = 2_166_136_261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16_777_619);
  return (h >>> 0) % BUCKETS;
}

/** Private parts are placeholders in the training data, so the same ones are used when reading. */
export function features(text: string): Map<number, number> {
  const t = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " [link] ")
    .replace(/(?:₹|\brs\.?|\binr\b)\s*[\d,.]*\d/g, " [amount] ")
    .replace(/[\d०-९][\d०-९,./-]*/g, " [number] ")
    .replace(/[^\p{L}\p{M}\[\]' ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = t.split(" ").filter(Boolean);
  const seen = new Set<number>();
  words.forEach((w, i) => {
    seen.add(bucket(`w:${w}`));
    if (i) seen.add(bucket(`p:${words[i - 1]} ${w}`));
    const padded = `<${w}>`;
    for (let n = 3; n <= 5; n++) for (let j = 0; j + n <= padded.length; j++) seen.add(bucket(`c:${padded.slice(j, j + n)}`));
  });
  const x = 1 / Math.sqrt(Math.max(1, seen.size));
  return new Map([...seen].map((b) => [b, x]));
}

function softmax(z: number[]): number[] {
  const top = Math.max(...z);
  const e = z.map((v) => Math.exp(v - top));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

function scores(w: Float32Array | Int8Array, k: number, bias: readonly number[], x: Map<number, number>): number[] {
  const z = [...bias];
  for (const [b, v] of x) for (let l = 0; l < LABELS; l++) z[l]! += w[b * LABELS + l]! * k * v;
  return z;
}

/** The same input always gives the same model: fixed order, fixed start, no randomness from outside. */
export function train(rows: readonly Example[], opts: { epochs?: number; rate?: number; l2?: number } = {}): Weights {
  const { epochs = 60, rate = 0.5, l2 = 1e-5 } = opts;
  const w = new Float32Array(BUCKETS * LABELS);
  const grown = new Float32Array(BUCKETS * LABELS).fill(1e-6);
  const bias = new Array<number>(LABELS).fill(0);
  const data = rows.map((r) => ({ x: features(r.text), y: REPLY_LABELS.indexOf(r.label) }));
  const count = data.reduce((c, d) => ((c[d.y] = (c[d.y] ?? 0) + 1), c), [] as number[]);
  let seed = 7;
  const random = () => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff) / 0x7fffffff);
  for (let e = 0; e < epochs; e++) {
    for (let i = data.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [data[i], data[j]] = [data[j]!, data[i]!];
    }
    for (const { x, y } of data) {
      const p = softmax(scores(w, 1, bias, x));
      const weight = data.length / (LABELS * (count[y] ?? 1));
      for (let l = 0; l < LABELS; l++) {
        const err = (p[l]! - (l === y ? 1 : 0)) * weight;
        bias[l]! -= rate * 0.02 * err;
        for (const [b, v] of x) {
          const at = b * LABELS + l;
          const g = err * v + l2 * w[at]!;
          grown[at]! += g * g;
          w[at]! -= (rate * g) / Math.sqrt(grown[at]!);
        }
      }
    }
  }
  const scale = w.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6);
  return { v: 1, scale, data: Buffer.from(Int8Array.from(w, (v) => Math.round((v / scale) * 127)).buffer).toString("base64"), bias, temperature: 1 };
}

export type LocalModel = (text: string) => { label: ReplyLabel; confidence: number };

export function load(m: Weights): LocalModel {
  const bytes = Buffer.from(m.data, "base64");
  if (m.v !== 1 || bytes.length !== BUCKETS * LABELS || m.bias.length !== LABELS) throw new Error("this reply model does not fit this version of Bahi");
  const w = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  return (text) => {
    const p = softmax(scores(w, m.scale / 127, m.bias, features(text)).map((z) => z / m.temperature));
    const best = p.indexOf(Math.max(...p));
    return { label: REPLY_LABELS[best]!, confidence: p[best]! };
  };
}

/** Find the temperature on rows the model did not learn from: too sure becomes less sure. */
export function calibrate(m: Weights, rows: readonly Example[]): Weights {
  let best = { t: 1, loss: Infinity };
  for (const t of [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8]) {
    const ask = load({ ...m, temperature: t });
    const loss = rows.reduce((s, r) => {
      const a = ask(r.text);
      return s - Math.log(Math.max(1e-6, a.label === r.label ? a.confidence : (1 - a.confidence) / (LABELS - 1)));
    }, 0);
    if (loss < best.loss) best = { t, loss };
  }
  return { ...m, temperature: best.t };
}

export interface Score {
  accuracy: number;
  /** Of the real disputes, how many were recognised. Missing one keeps reminders going to an upset customer. */
  disputeAccuracy: number;
}
export function score(ask: (text: string) => { label: string }, rows: readonly Example[]): Score {
  const hit = rows.filter((r) => ask(r.text).label === r.label);
  const disputes = rows.filter((r) => r.label === "dispute");
  return { accuracy: hit.length / Math.max(1, rows.length), disputeAccuracy: hit.filter((r) => r.label === "dispute").length / Math.max(1, disputes.length) };
}

/** A new model takes a place only when it is better overall and not worse at disputes. */
export function mayReplace(candidate: Score, now: Score): boolean {
  return candidate.accuracy > now.accuracy && candidate.disputeAccuracy >= now.disputeAccuracy;
}
