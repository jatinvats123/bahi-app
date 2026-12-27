/**
 * npm run eval:commands                     plan the 100 owner commands, run them in mock mode, report
 * npm run eval:commands -- --cached         run the saved plans again (after a code fix; no model calls)
 * npm run eval:commands -- --model <id> --pace 13
 *
 * fixtures/commands.csv holds each command with the tool and fields it should lead to; the owner
 * checks those. A free Gemini key allows 20 requests a day, so the model plans 25 commands per
 * request, with Bahi's own prompt, tool texts and ledger. Each plan then goes through the real tools in
 * mock mode, so the amount parser, client matching and guards are tested with the model's own values.
 * This is not the full step-by-step agent: npm run eval:agent covers that on a few scenarios.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import Papa from "papaparse";
import { z } from "zod";
import { flag, loadLocalEnv } from "./lib/env";

loadLocalEnv();
if (existsSync(".env") && !process.env.GEMINI_API_KEY) process.loadEnvFile(".env");
Object.assign(process.env, { SWYTCH_MODE: "mock", AGENT_MODE: "live", LIVE_GUEST: "0" });

const BATCH = Number(process.argv.includes("--batch") ? process.argv[process.argv.indexOf("--batch") + 1] : 25);
const PLANS = ".tmp/command-plans.json";
const arg = (n: string) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined);
const TOOLS = ["create_and_send_invoice", "send_payment_reminder", "get_ledger", "daily_brief", "mark_invoice_paid", "refund_payment", "list_inbox", "check_invoice_status", "ask_owner"] as const;

interface Row { id: string; command: string; tool: string; clientId: string; amountInr: string; dueInDays: string; detail: string }
const PlanSchema = z.object({
  id: z.string(),
  tool: z.enum(TOOLS),
  clientName: z.string().describe("The client as the owner said it. Empty when none was named."),
  amountInr: z.number().nullable().describe("Only when the owner said an amount for this action"),
  amountPhrase: z.string().describe("The exact amount words, else empty"),
  description: z.string(),
  dueInDays: z.number().nullable().describe("Only when the owner said a time"),
  filter: z.enum(["all", "unpaid", "overdue", "paid_today", ""]).describe("get_ledger only"),
  invoiceIds: z.array(z.string()).describe("Invoices from the ledger this action is for"),
});
type Plan = z.infer<typeof PlanSchema>;

async function main() {
  const rows = Papa.parse<Row>(readFileSync("fixtures/commands.csv", "utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data;
  const { generateText, Output } = await import("ai");
  const { modelCandidatesFromEnv, AGENT_PROVIDER_OPTIONS } = await import("../src/lib/agent/model");
  const { buildSystemPrompt } = await import("../src/lib/agent/prompt");
  const { createAgentTools, createRunState } = await import("../src/lib/agent/tools");
  const { resolveClient } = await import("../src/lib/agent/resolve-client");
  const { createIntegrations } = await import("../src/lib/integrations");
  const { resetMockWorld } = await import("../src/lib/integrations/mock/world");
  const { getDb } = await import("../src/lib/db/client");
  const { reseedFixtures } = await import("../src/lib/db/seed");
  const { FIRST_SHOP, setShopForProcess } = await import("../src/lib/tenant");
  const { listClients } = await import("../src/lib/store/customers");
  const { listInvoices } = await import("../src/lib/store/invoices");
  const { nextSendTime } = await import("../src/lib/collect/schedule");

  const db = await getDb();
  const now = nextSendTime(new Date());
  const io = createIntegrations("mock");
  const reset = async () => {
    resetMockWorld(now);
    await reseedFixtures(db, now);
    await setShopForProcess(FIRST_SHOP, db);
  };
  await reset();
  const clients = await listClients(db);
  const make = (command: string) =>
    createAgentTools({ integrations: io, db, emit: () => undefined, command, by: "owner", clients, config: { businessName: "DukaanSetu", approvalThresholdInr: 50_000, opsChannel: "bahi-ops", approvalsChannel: "approvals" }, now: () => now, state: createRunState() });

  // ---- plan
  const saved = existsSync(PLANS) ? (JSON.parse(readFileSync(PLANS, "utf8")) as { model: string; plans: Plan[] }) : null;
  let plans = saved?.plans ?? [];
  let modelId = saved?.model ?? "";
  if (!flag("cached")) {
    const want = arg("model");
    const pick = modelCandidatesFromEnv().find((c) => !want || c.model.modelId.includes(want));
    if (!pick) throw new Error("No model key is set.");
    modelId = pick.model.modelId;
    plans = [];
    const tools = make("");
    const ledger = (await listInvoices(db, { now })).map((i) => `${i.id} ${i.clientName}, ${i.description}, ${i.amountInr}, ${i.status}, due ${i.dueOn}${i.paidOn ? `, paid ${i.paidOn}` : ""}`).join("\n");
    const system = `${buildSystemPrompt({ now, businessName: "DukaanSetu", approvalThresholdInr: 50_000, opsChannel: "bahi-ops" })}

PLANNING ONLY
You get ${BATCH} separate commands from the owner. They do not depend on each other. For each, name the ONE tool that finishes what was asked and its values. The lookups are done already: their results are below. Return exactly one entry for every id. Use ask_owner when you would have to ask the owner first because the client or the amount is missing or unknown.
Tools:
${TOOLS.filter((t) => t !== "ask_owner").map((t) => `- ${t}: ${String(tools[t].description)}`).join("\n")}
Clients (what find_client knows): ${clients.map((c) => `${c.name} (${c.contact})`).join(", ")}
Ledger (what get_ledger "all" returns):
${ledger}`;
    // What is still missing is asked for again: long lists make a model skip lines, and that says nothing about the commands.
    for (let left = rows, asked = 0; left.length && asked < Math.ceil(rows.length / BATCH) + 2; left = rows.filter((r) => !plans.some((p) => p.id === r.id)), asked++) {
      if (asked) await new Promise((r) => setTimeout(r, Number(arg("pace") ?? 0) * 1000));
      const part = left.slice(0, BATCH);
      const { output } = await generateText({ model: pick.model, instructions: system, prompt: part.map((r) => `${r.id}: ${r.command}`).join("\n"), output: Output.array({ element: PlanSchema }), maxRetries: 2, temperature: 0, providerOptions: AGENT_PROVIDER_OPTIONS });
      plans.push(...output.filter((o) => part.some((r) => r.id === o.id) && !plans.some((p) => p.id === o.id)));
      console.log(`${plans.length}/${rows.length} planned`);
    }
    mkdirSync(".tmp", { recursive: true });
    writeFileSync(PLANS, JSON.stringify({ model: modelId, plans }, null, 1));
  }

  // ---- run each plan and compare
  const results: { row: Row; problems: { kind: string; text: string }[] }[] = [];
  for (const row of rows) {
    const p = plans.find((x) => x.id === row.id);
    const problems: { kind: string; text: string }[] = [];
    const say = (kind: string, text: string) => void problems.push({ kind, text });
    if (!p) say("no plan", "the model left it out");
    else if (!row.tool.split(" ").includes(p.tool)) say("tool", `wanted ${row.tool}, got ${p.tool}`);
    else if (p.tool !== "ask_owner") {
      const found = p.clientName ? resolveClient(clients, p.clientName) : null;
      const client = found?.status === "matched" ? found.client.id : "";
      const ids = [...p.invoiceIds].sort().join(" ");
      if (row.clientId && p.tool === "create_and_send_invoice" && client !== row.clientId) say("client", `wanted ${row.clientId}, "${p.clientName}" gave ${client || (found?.status ?? "none")}`);
      if (row.amountInr && p.amountInr !== Number(row.amountInr)) say("amount", `wanted ${row.amountInr}, got ${p.amountInr}`);
      if (row.dueInDays && p.dueInDays !== Number(row.dueInDays)) say("due", `wanted ${row.dueInDays} days, got ${p.dueInDays}`);
      if (p.tool === "get_ledger" && row.detail && !row.detail.split(" ").includes(p.filter)) say("filter", `wanted ${row.detail}, got ${p.filter}`);
      if (p.tool !== "get_ledger" && row.detail && ids !== row.detail) say("invoice", `wanted ${row.detail}, got ${ids || "none"}`);
      if (!problems.length) {
        await reset();
        const tools = make(row.command);
        const o = { toolCallId: row.id, messages: [], context: undefined as never };
        const outs: unknown[] = [];
        if (p.tool === "create_and_send_invoice") outs.push(await tools.create_and_send_invoice.execute!({ clientId: client, amountInr: p.amountInr!, ...(p.amountPhrase ? { amountPhrase: p.amountPhrase } : {}), description: p.description || "Services", dueInDays: p.dueInDays ?? 7 }, o));
        for (const id of p.tool === "send_payment_reminder" ? p.invoiceIds : []) {
          const inv = (await listInvoices(db, { now })).find((i) => i.id === id);
          outs.push(await tools.send_payment_reminder.execute!({ clientId: inv?.clientId ?? "", invoiceId: id, message: "Namaste ji, ek chhota sa reminder. Payment kar dijiyega. Dhanyavaad." }, o));
        }
        if (p.tool === "mark_invoice_paid") outs.push(await tools.mark_invoice_paid.execute!({ invoiceId: p.invoiceIds[0] ?? "" }, o));
        if (p.tool === "refund_payment" && p.invoiceIds[0]) outs.push(await tools.refund_payment.execute!({ invoiceId: p.invoiceIds[0], ...(p.amountInr ? { amountInr: p.amountInr } : {}), reason: "owner asked" }, o));
        for (const r of outs as { ok: boolean; error?: string; message?: string }[]) {
          // A policy stopping a refund is the right outcome; anything else that refuses is a failure.
          if (!r.ok && r.error !== "policy_blocked") say(`refused: ${r.error}`, r.message ?? "");
        }
      }
    }
    results.push({ row, problems });
  }

  const passed = results.filter((r) => !r.problems.length).length;
  const kinds = new Map<string, number>();
  for (const r of results) for (const k of new Set(r.problems.map((p) => p.kind))) kinds.set(k, (kinds.get(k) ?? 0) + 1);
  const top = [...kinds].sort((a, b) => b[1] - a[1]);
  const text = [
    "# Owner command check",
    "",
    `**${passed} of ${results.length} commands pass** with \`${modelId}\` (${new Date().toISOString().slice(0, 10)}, \`npm run eval:commands\`). The model plans ${BATCH} commands per request, and each plan runs through the real tools in mock mode.`,
    "",
    "The expected tool and fields are in [`fixtures/commands.csv`](../fixtures/commands.csv).",
    "",
    ...(top.length ? ["| Failure | Commands |", "| --- | --- |", ...top.map(([k, n]) => `| ${k} | ${n} |`), "", "| Command | Problem |", "| --- | --- |", ...results.filter((r) => r.problems.length).map((r) => `| ${r.row.id} ${r.row.command} | ${r.problems.map((p) => `${p.kind}: ${p.text}`).join("; ").replaceAll("|", "/")} |`)] : ["No failures."]),
    "",
  ].join("\n");
  writeFileSync("docs/COMMANDS.md", text);
  console.log(`${passed}/${results.length}`, Object.fromEntries(top));
  for (const r of results) if (r.problems.length) console.log(`${r.row.id} ${r.row.command}\n     ${r.problems.map((p) => `${p.kind}: ${p.text}`).join("; ").slice(0, 220)}`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message.slice(0, 400) : e);
    process.exit(1);
  },
);
