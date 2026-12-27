/**
 * npm run policies:sync               write .swytchcode/integrations/policies.json and validate it
 * npm run policies:sync -- --probe    also dry-run sample calls through the real Swytchcode kernel
 *                                     and check every decision against Bahi's local evaluator
 * npm run policies:sync -- --check    exit 1 if policies.json is out of date (no writes)
 *
 * The rules come from policies/india-smb, the limits and customer lists from the shops table. The
 * running app writes the file again by itself when a shop changes something; this is for the start,
 * after changing the environment, and for CI. The live file is gitignored because its allowlists
 * encode real addresses. policies/india-smb/policies.json is the same set for one shop with
 * placeholder customers, for others to reuse.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { flag, loadLocalEnv, openFirstShop, table } from "./lib/env";

loadLocalEnv();

const root = process.env.SWYTCHCODE_PROJECT_DIR || process.cwd();
const policiesPath = path.join(root, ".swytchcode", "integrations", "policies.json");
const publicPath = path.join(process.cwd(), "policies", "india-smb", "policies.json");

let bin = "swytchcode";

function swy(args: string[], input = ""): { code: number | null; out: string } {
  const r = spawnSync(bin, args, { cwd: root, input, env: { ...process.env, SWYTCHCODE_NO_TELEMETRY: "1" }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  if (r.error) return { code: null, out: `Could not run ${bin}: ${r.error.message}` };
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

async function main() {
  const { buildPoliciesFile, evaluatePolicies, approvalStamp, POLICY_TARGETS } = await import("../src/lib/guardrails/policies");
  const { guardrailConfig } = await import("../src/lib/guardrails/config");
  const { getClients } = await import("../src/lib/fixtures");
  const { getDb } = await import("../src/lib/db/client");
  const { buildRfc822, encodeBase64Url } = await import("../src/lib/integrations/gmail/parse");
  const { toPaypalMoney } = await import("../src/lib/integrations/money");

  const { syncNiyam } = await import("../src/lib/guardrails/sync");
  const { resolveSwytchcodeBinary } = await import("../src/lib/swytch/transport");
  bin = resolveSwytchcodeBinary(process.env, root) ?? "swytchcode";

  // Mock mode (CI) has the sample shop. A live install may have no shop yet, which is fine: nobody can write to anyone.
  const db = process.env.SWYTCH_MODE === "live" ? await getDb() : (await openFirstShop()).db;
  const shops = await guardrailConfig(db);
  const json = `${JSON.stringify(buildPoliciesFile(shops), null, 2)}\n`;
  const cfg = { ...shops, shops: undefined, allowedRecipients: getClients().map((c) => c.email), allowedNumbers: getClients().flatMap((c) => c.phone ?? []) };
  const file = buildPoliciesFile(cfg);
  const publicJson = `${JSON.stringify(file, null, 2)}\n`;

  const current = existsSync(policiesPath) ? readFileSync(policiesPath, "utf8") : "";
  if (flag("check")) {
    if (current !== json) {
      console.error("policies.json is out of date. Run: npm run policies:sync");
      process.exit(1);
    }
    console.log("policies.json is up to date.");
    return;
  }

  await syncNiyam();
  writeFileSync(publicPath, publicJson);
  const write = (text: string) => {
    writeFileSync(policiesPath, text);
    const v = swy(["policy", "validate"]);
    console.log(v.out.trim());
    if (v.code === 0) return;
    if (/operator "[a-z_]+" is not valid|unknown field|version/i.test(v.out)) console.error("These policies need swytchcode 2.28 or newer (check: swy --version). On Windows with Smart App Control use the Docker image: docker compose run --rm bahi npm run policies:sync");
    process.exit(1);
  };
  write(json);
  console.log(`Wrote ${path.relative(process.cwd(), policiesPath)} (${file.policies.length} policies for ${shops.shops?.length ?? 0} shop(s), approval mode ${cfg.approvalMode}).`);
  if (!flag("probe")) return;

  // A call for a shop stops at its connected account before any policy, also in a dry run. So the probe
  // uses the one-shop file without a tenant; the $tenant rules are covered by the tests inside the file.
  write(publicJson);

  // ---- probe: real kernel (dry run, no network) vs local evaluator
  const money = (inr: number, currency: "INR" | "USD") => toPaypalMoney(inr, { currency, inrPerUsd: cfg.inrPerUsd });
  const invoice = (inr: number, currency: "INR" | "USD", memo?: string) => ({
    detail: { currency_code: currency, invoice_date: "2026-09-26", reference: "bahi-probe", ...(memo ? { memo } : {}) },
    invoicer: { business_name: "Probe" },
    primary_recipients: [{ billing_info: { email_address: "payer@example.com" } }],
    items: [{ name: "probe", quantity: "1", unit_amount: money(inr, currency), unit_of_measure: "QUANTITY" }],
  });
  const mail = (to: string) => ({ raw: encodeBase64Url(buildRfc822({ to, subject: "Probe", text: "probe" })) });
  const known = cfg.allowedRecipients[0] ?? "nobody@example.com";
  const t = cfg.approvalThresholdInr;
  const r = cfg.refundBlockThresholdInr;

  const link = (amount: number, stamp?: string) => ({ amount, currency: "INR", reference_id: "bahi-probe", description: "probe", notes: { customer_id: "cl_probe", ...(stamp ? { bahi_approval: stamp } : {}) } });

  type Case = { name: string; tool: string; input: { body?: unknown; params?: Record<string, string> }; expect: string };
  const approvalId = "apr_probe0001";
  const cases: Case[] = [
    { name: `invoice ${t} INR (at threshold)`, tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(t, "INR") }, expect: "allowed" },
    { name: `invoice ${t + 1} INR`, tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(t + 1, "INR") }, expect: "invoice-approval-over-threshold" },
    { name: `invoice ${t} INR as USD`, tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(t, "USD") }, expect: "allowed" },
    { name: `invoice ${t + 100} INR as USD`, tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(t + 100, "USD") }, expect: "invoice-approval-over-threshold" },
    { name: "invoice 15,000 INR as USD", tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(15_000, "USD") }, expect: "allowed" },
    { name: "invoice 80,000 INR as USD, approval stamp", tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(80_000, "USD", approvalStamp(approvalId, "owner")) }, expect: cfg.approvalMode === "desk" ? "allowed" : "invoice-approval-over-threshold" },
    { name: "invoice 80,000 INR as USD, fake stamp", tool: POLICY_TARGETS.invoiceCreate, input: { body: invoice(80_000, "USD", "Bahi approval apr_x") }, expect: "invoice-approval-over-threshold" },
    { name: "refund, no amount (full)", tool: POLICY_TARGETS.refund, input: { params: { capture_id: "PROBE" }, body: { note_to_payer: "probe" } }, expect: "block-large-refunds" },
    { name: `refund ${r} INR as USD`, tool: POLICY_TARGETS.refund, input: { params: { capture_id: "PROBE" }, body: { amount: money(r, "USD") } }, expect: "allowed" },
    { name: `refund ${r + 500} INR as USD`, tool: POLICY_TARGETS.refund, input: { params: { capture_id: "PROBE" }, body: { amount: money(r + 500, "USD") } }, expect: "block-large-refunds" },
    { name: "refund 15,000 INR", tool: POLICY_TARGETS.refund, input: { params: { capture_id: "PROBE" }, body: { amount: money(15_000, "INR") } }, expect: "block-large-refunds" },
    { name: "email a known client", tool: POLICY_TARGETS.gmailSend, input: { params: { userId: "me" }, body: mail(known) }, expect: "allowed" },
    { name: "email a known client (upper case)", tool: POLICY_TARGETS.gmailSend, input: { params: { userId: "me" }, body: mail(known.toUpperCase()) }, expect: "allowed" },
    { name: "email an outsider", tool: POLICY_TARGETS.gmailSend, input: { params: { userId: "me" }, body: mail("attacker@evil.example") }, expect: "email-known-clients-only" },
    { name: "link at the limit", tool: POLICY_TARGETS.linkCreate, input: { body: link(t * 100) }, expect: "allowed" },
    { name: "link above the limit", tool: POLICY_TARGETS.linkCreate, input: { body: link(t * 100 + 100) }, expect: "link-approval-over-threshold" },
    { name: "link above the limit, stamped", tool: POLICY_TARGETS.linkCreate, input: { body: link(t * 100 + 100, approvalStamp(approvalId, "owner")) }, expect: cfg.approvalMode === "desk" ? "allowed" : "link-approval-over-threshold" },
    { name: "refund of a payment from an email", tool: POLICY_TARGETS.linkRefund, input: { params: { payment_id: "pay_stranger" }, body: { amount: 50_000 } }, expect: "block-refund-unknown-payment" },
    { name: "card number to Slack", tool: POLICY_TARGETS.slackPost, input: { body: { channel: "C1", text: "card 4111 1111 1111 1111" } }, expect: "block-card-numbers-outgoing" },
    { name: "WhatsApp a stranger", tool: POLICY_TARGETS.whatsappSend, input: { params: { AccountSid: "ACprobe" }, body: { To: "whatsapp:+15005550006", From: "whatsapp:+14155238886", Body: "probe" } }, expect: "whatsapp-known-numbers-only" },
    ...(cfg.allowedNumbers[0] ? [{ name: "WhatsApp a client", tool: POLICY_TARGETS.whatsappSend, input: { params: { AccountSid: "ACprobe" }, body: { To: `whatsapp:${cfg.allowedNumbers[0]}`, From: "whatsapp:+14155238886", Body: "probe" } }, expect: "allowed" }] : []),
    { name: "email a look-alike address", tool: POLICY_TARGETS.gmailSend, input: { params: { userId: "me" }, body: mail(`${known}.evil.example`) }, expect: "email-known-clients-only" },
  ];

  const rows: string[][] = [["case", "expected", "kernel", "local", "ok"]];
  let bad = 0;
  for (const c of cases) {
    const args = ["exec", c.tool, "--dry-run", "--json", "--stdin"];
    const res = swy(args, JSON.stringify(c.input));
    const m = /blocked by policy \\?"([^"\\]+)\\?"/.exec(res.out) ?? /Approval requested for \S+ \(policy "([^"]+)"\)/.exec(res.out);
    const kernel = m?.[1] ?? (res.code === 0 ? "allowed" : `error (exit ${String(res.code)})`);
    const local = evaluatePolicies(file.policies, c.tool, c.input);
    const localName = local.decision === "allowed" ? "allowed" : local.policy.id;
    const ok = kernel === c.expect && localName === c.expect;
    if (!ok) {
      bad++;
      if (!m && res.code !== 0) console.error(`\n[${c.name}] kernel output:\n${res.out.split("\n").filter((l) => !l.includes("request tool=")).join("\n").slice(0, 600)}`);
    }
    rows.push([c.name, c.expect, kernel, localName, ok ? "yes" : "NO"]);
  }
  write(json);
  console.log(`\n${table(rows)}\n`);
  if (bad) {
    console.error(`${bad} probe case(s) disagree.`);
    process.exit(1);
  }
  console.log("Every probe decision matches between the Swytchcode kernel and Bahi's evaluator. No network calls were made (dry run).");
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
