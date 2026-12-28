/**
 * npm run export:corrections   the owners' corrections -> ml/data/corrections.jsonl, for ml/train.py
 *
 * Only shops whose owner ticked "Bahi ko seekhne dein". Names, numbers, amounts, emails and links were
 * replaced when the correction was saved, and the rows go when the consent goes. The file is gitignored.
 * Read it before you train: a name that is in no customer list cannot be recognised.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { loadLocalEnv } from "./lib/env";

loadLocalEnv();

async function main() {
  const { getDb } = await import("../src/lib/db/client");
  const { corrections } = await import("../src/lib/db/schema");
  const rows = await (await getDb()).select({ text: corrections.text, label: corrections.label }).from(corrections);
  mkdirSync("ml/data", { recursive: true });
  // No shop, customer or date goes along: just the words and what they meant.
  writeFileSync("ml/data/corrections.jsonl", rows.map((r) => `${JSON.stringify(r)}\n`).sort().join(""));
  console.log(`${rows.length} correction(s) in ml/data/corrections.jsonl.`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
