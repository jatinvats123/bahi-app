import "server-only";
import { APP_NAME } from "../brand";
import { getSettings } from "../store/settings";
import type { ExecError } from "../swytch/errors";
import type { ToolDef } from "../swytch/tools";
import { tenantDb } from "../tenant";
import { isTellingOwner } from "./trigger";

/** Policy id shown when the owner's emergency stop holds a call back. */
export const STOP_ID = "bahi-emergency-stop";

/**
 * The emergency stop, asked immediately before every external call (live runtime and mock twin).
 * Anything that sends, creates, changes or moves money is held while the switch is on; plain reads
 * still work so the owner can look around. If the switch cannot be read, the call does not go out.
 * One thing passes: the alert email to the owner's own address (alert-mail.ts). Otherwise pressing
 * stop would be a way to silence the alarm.
 */
export async function stopProblem(def: Pick<ToolDef, "mutating"> | undefined): Promise<ExecError | null> {
  if ((def && !def.mutating) || isTellingOwner()) return null;
  try {
    if (!(await getSettings(tenantDb())).stopped) return null;
    return { kind: "policy_blocked", policyId: STOP_ID, message: `Emergency stop is on. Nothing is sent and no money moves until the owner starts ${APP_NAME} again.` };
  } catch (e) {
    console.error("[stop] the switch could not be read", e);
    return { kind: "policy_blocked", policyId: STOP_ID, message: "The emergency stop could not be read, so nothing was sent." };
  }
}
