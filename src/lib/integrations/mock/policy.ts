import { guardrailConfig } from "../../guardrails/config";
import { buildPolicies, evaluatePolicies, isApprovalGate, type CallInput, type PastCall, type Policy } from "../../guardrails/policies";
import type { ExecError } from "../../swytch/errors";
import { tenantDb, tenantId } from "../../tenant";

/**
 * Mock mode enforces the same generated policies as Swytchcode (same bodies, same rules,
 * Bahi's evaluator that `npm run policies:sync -- --probe` checks against the real kernel).
 * Always in desk mode: there is no Swytchcode HITL to wait for in mock mode.
 */
export async function mockPolicies(): Promise<Policy[]> {
  return buildPolicies({ ...(await guardrailConfig(tenantDb())), approvalMode: "desk" });
}

export function mockPolicyCheck(policies: readonly Policy[], tool: string, input: CallInput, history: readonly PastCall[]): ExecError | null {
  const d = evaluatePolicies(policies, tool, { ...input, tenant: tenantId() }, history);
  if (d.decision === "allowed") return null;
  const message = `${d.policy.action.message} (mock)`;
  if (isApprovalGate(d.policy.id)) return { kind: "approval_required", approvalVia: "bahi", policyId: d.policy.id, message, exitCode: 6 };
  return { kind: "policy_blocked", policyId: d.policy.id, message, exitCode: 6, category: "policy_denied" };
}
