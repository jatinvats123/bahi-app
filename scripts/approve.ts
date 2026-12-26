/**
 * npm run approve                      list pending approvals
 * npm run approve -- <apr_id|latest>   approve one
 * npm run approve -- <apr_id|latest> --deny
 *
 * The same decision as the dashboard's buttons, from a terminal, through the running server
 * (BAHI_PUBLIC_URL). The embedded database allows one process only, so this never opens it.
 */
import { flag, loadLocalEnv, table } from "./lib/env";

loadLocalEnv();

interface Row {
  id: string;
  client: string;
  amountInr: number;
  policyId: string;
  expiresAt: string;
}

const base = (process.env.BAHI_PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "");
const password = process.env.OWNER_PASSWORD?.trim();
const headers = { "content-type": "application/json", ...(password ? { authorization: `Basic ${Buffer.from(`owner:${password}`).toString("base64")}` } : {}) };

async function main() {
  const { formatINR, formatTimeIST } = await import("../src/lib/format");
  const res = await fetch(`${base}/api/approvals`, { headers });
  if (!res.ok) throw new Error(`${base} answered ${res.status}. Is Bahi running there?`);
  const { pending } = (await res.json()) as { pending: Row[] };
  const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const row = arg === "latest" ? pending[0] : pending.find((a) => a.id === arg);
  if (!arg || !row) {
    if (arg && arg !== "latest") console.error(`${arg} is not waiting for a decision.`);
    console.log(pending.length ? table([["id", "client", "amount", "policy", "expires"], ...pending.map((a) => [a.id, a.client, formatINR(a.amountInr), a.policyId, formatTimeIST(a.expiresAt)])]) : "Koi approval baaki nahi hai.");
    process.exitCode = arg ? 1 : 0;
    return;
  }
  const decision = flag("deny") ? "deny" : "approve";
  const done = await fetch(`${base}/api/approvals/${row.id}`, { method: "POST", headers, body: JSON.stringify({ decision }) });
  if (!done.ok) throw new Error(((await done.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${done.status}`);
  console.log(`${row.id}: ${row.client} ${formatINR(row.amountInr)} -> ${decision}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
