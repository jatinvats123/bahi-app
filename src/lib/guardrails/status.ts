import "server-only";
import { readFile } from "node:fs/promises";
import { getEnv } from "../env";
import type { Translate } from "../i18n/core";
import { loadSwytchProject } from "../swytch/project";
import { currentShop, tenantDb } from "../tenant";
import { listClients } from "../store/customers";
import { alertStatus } from "./alert-mail";
import { guardrailConfig } from "./config";
import { policiesPath } from "./sync";
import { buildPoliciesFile, explainPolicies, type PolicyExplainer } from "./policies";

export interface GuardrailStatus {
  policies: (PolicyExplainer & { active: boolean })[];
  /** policies.json matches what `npm run policies:sync` would write. */
  inSync: boolean;
  fileMissing: boolean;
  /** Where the email about stopped attempts goes. */
  alerts: { email: string | null; waiting: number; lastAt: string | null };
  approvalMode: "desk" | "native";
  approvalTimeoutSec: number;
  idempotency: { library: string; mode: string; header: string | null }[];
}

/** For the Settings Guardrails panel. Never throws. */
export async function guardrailStatus(t: Translate): Promise<GuardrailStatus> {
  const env = getEnv();
  const mock = env.SWYTCH_MODE === "mock";
  const cfg = await guardrailConfig(tenantDb());
  const { approvalThresholdInr, refundBlockThresholdInr } = currentShop();
  const dir = env.SWYTCHCODE_PROJECT_DIR ?? process.cwd();
  const expected = `${JSON.stringify(buildPoliciesFile(cfg), null, 2)}\n`;
  let current = "";
  try {
    current = await readFile(/*turbopackIgnore: true*/ policiesPath(), "utf8");
  } catch {
    current = "";
  }
  let activeIds = new Set<string>();
  let idempotency: GuardrailStatus["idempotency"] = [];
  try {
    const project = await loadSwytchProject(dir);
    activeIds = new Set(project.policies.map((p) => p.id));
    idempotency = Object.entries(project.manifest)
      .filter(([k]) => project.integrations.has(k))
      .map(([k, v]) => ({ library: k, mode: v.execution_policy?.idempotency?.mode ?? "none", header: v.execution_policy?.idempotency?.header_name ?? null }));
  } catch {
    // no project: everything shows as inactive
  }
  return {
    policies: explainPolicies({ approvalMode: cfg.approvalMode, approvalThresholdInr, refundBlockThresholdInr, recipientCount: (await listClients()).filter((c) => c.email).length }, t).map((p) => ({ ...p, active: mock || activeIds.has(p.id) })),
    inSync: mock || current === expected,
    fileMissing: !mock && current === "",
    alerts: await alertStatus(tenantDb()).catch(() => ({ email: currentShop().email, waiting: 0, lastAt: null })),
    approvalMode: cfg.approvalMode,
    approvalTimeoutSec: env.APPROVAL_TIMEOUT_SEC,
    idempotency,
  };
}
