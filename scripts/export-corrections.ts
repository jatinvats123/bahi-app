/**
 * npm run export:corrections   replies an owner corrected -> ml/data/corrections.jsonl, for training
 *
 * Only shops whose owner ticked "Bahi ko seekhne dein", and only corrections made after that. Names
 * from the shop's customer list, numbers, amounts, emails and links are replaced first. The file is
 * gitignored. Read it before you train: a name that is in no customer list cannot be recognised.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { and, eq, gte, isNotNull } from "drizzle-orm";
import { loadLocalEnv } from "./lib/env";

loadLocalEnv();

async function main() {
  const { getDb } = await import("../src/lib/db/client");
  const { replies, settings, shops } = await import("../src/lib/db/schema");
  const { asTenant } = await import("../src/lib/tenant");
  const { listClients } = await import("../src/lib/store/customers");
  const { anonymise } = await import("../src/lib/collect/anonymise");
  const db = await getDb();
  const willing = await db.select({ id: shops.id, name: shops.name, since: settings.trainingConsentAt }).from(shops).innerJoin(settings, eq(settings.workspace, shops.id)).where(isNotNull(settings.trainingConsentAt));
  const lines: string[] = [];
  for (const shop of willing) {
    const names = await asTenant(shop.id, async () => [shop.name, ...(await listClients(db)).flatMap((c) => [c.name, c.contact, ...c.aliases])], db);
    const rows = await db.select({ text: replies.text, label: replies.correctedLabel }).from(replies).where(and(eq(replies.workspace, shop.id), isNotNull(replies.correctedLabel), gte(replies.correctedAt, shop.since!)));
    // No shop, customer or date goes along: just the words and what they meant.
    lines.push(...rows.map((r) => JSON.stringify({ text: anonymise(r.text, names), label: r.label })));
  }
  mkdirSync("ml/data", { recursive: true });
  writeFileSync("ml/data/corrections.jsonl", lines.sort().map((l) => `${l}\n`).join(""));
  console.log(`${lines.length} correction(s) from ${willing.length} shop(s) that agreed, in ml/data/corrections.jsonl.`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
