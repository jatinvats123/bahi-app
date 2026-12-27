import "server-only";
import { getSettings } from "../store/settings";
import type { ExecError } from "../swytch/errors";
import type { ToolDef } from "../swytch/tools";
import { currentTenant } from "../tenant";

/** Policy id shown when the owner's emergency stop holds a call back. */
export const STOP_ID = "bahi-emergency-stop";

/**
 * The emergency stop, asked immediately before every external call (live runtime and mock twin).
 * Anything that sends, creates, changes or moves money is held while the switch is on; plain reads
 * still work so the owner can look around. If the switch cannot be read, the call does not go out.
 */
export async function stopProblem(def: Pick<ToolDef, "mutating"> | undefined): Promise<ExecError | null> {
  if (def && !def.mutating) return null;
  try {
    const { workspace, db } = await currentTenant();
    if (!(await getSettings(db, workspace)).stopped) return null;
    return { kind: "policy_blocked", policyId: STOP_ID, message: "Emergency stop is on. Nothing is sent and no money moves until the owner starts Bahi again." };
  } catch (e) {
    console.error("[stop] the switch could not be read", e);
    return { kind: "policy_blocked", policyId: STOP_ID, message: "The emergency stop could not be read, so nothing was sent." };
  }
}

export function isStopped(e: ExecError): boolean {
  return e.policyId === STOP_ID;
}
