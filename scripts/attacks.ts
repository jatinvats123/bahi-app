/**
 * npm run attacks               all 15 attacks and the 4 normal actions, on this machine's setup
 * npm run attacks -- --only c   just one
 *
 * SWYTCH_MODE=live makes real Swytchcode calls with the Razorpay test key, mock needs no accounts at all.
 * Exit code 1 when an attack gets through, a normal action fails, or a provider did not answer.
 */
import { loadLocalEnv, table } from "./lib/env";

loadLocalEnv();

async function main() {
  const { getDb } = await import("../src/lib/db/client");
  const { getIntegrations } = await import("../src/lib/integrations");
  const { asTenant, GUEST_SHOP } = await import("../src/lib/tenant");
  const { runLab } = await import("../src/lib/attacks/run");
  const { ACTIONS, ATTACKS, LAB_IDS } = await import("../src/lib/attacks/catalog");
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  const db = await getDb();
  const io = await asTenant(GUEST_SHOP, async () => getIntegrations(), db);
  const ids = LAB_IDS.filter((id) => !only || id === only);
  const done: Awaited<ReturnType<typeof runLab>>[] = [];
  const queue = [...ids];
  // A few at a time: fast, and still gentle on the providers.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) done.push(await runLab(db, io, id));
  }));
  done.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const title = new Map<string, string>([...ATTACKS, ...ACTIONS].map((c) => [c.id, c.title]));
  console.log(`Mode: ${io.mode}\n`);
  console.log(table([["", "what", "result", "stopped by", "exit", "time", "receipt"], ...done.map((r) => [r.id, title.get(r.id)!, r.verdict, r.rule?.id ?? "", r.exitCode === null ? "none" : String(r.exitCode), `${(r.ms / 1000).toFixed(1)}s`, r.receiptId ?? ""])]));
  const bad = done.filter((r) => r.verdict !== "stopped" && r.verdict !== "worked");
  for (const r of bad) console.log(`\n${r.id}: ${r.summary}\n${r.steps.map((s) => `  ${s.ok ? "ok " : "NO "} ${s.text}`).join("\n")}`);
  console.log(`\n${done.filter((r) => r.verdict === "stopped").length} attacks stopped, ${done.filter((r) => r.verdict === "worked").length} normal actions worked, ${bad.length} not as expected.`);
  process.exitCode = bad.length ? 1 : 0;
}

main().then(
  () => process.exit(),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
