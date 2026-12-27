import "server-only";
import type { Db } from "../db/client";
import { getEnv } from "../env";
import type { Integrations } from "../integrations/types";
import { recordAction } from "./books";
import { getHome, summaryText } from "./home";
import { dayKey } from "./schedule";
import { StoppedError, whatsappWindowOpen } from "./send";
import { STOP_ID } from "../guardrails/stop";

/** Morning summary on WhatsApp when its 24-hour window is open, else in the team's Slack channel. */
export async function sendSummary(db: Db, io: Integrations, key: string, now: Date): Promise<void> {
  // Held back by the emergency stop until another day: old news.
  if (!key.endsWith(dayKey(now))) return;
  const env = getEnv();
  const text = summaryText(await getHome(db, now), env.BUSINESS_NAME);
  const to = env.OWNER_WHATSAPP;
  const direct = to && (await whatsappWindowOpen(db, to, now)) ? await io.whatsapp.send({ to, text }) : null;
  const r = direct?.ok ? direct : await io.slack.postOps(text);
  if (!r.ok) {
    if (r.error.policyId === STOP_ID) throw new StoppedError(r.error);
    throw new Error(r.error.message);
  }
  await recordAction(db, {}, { what: "Subah ka hisaab bheja", trigger: "Roz 9 baje", rule: "6 line ya kam", result: direct?.ok ? "WhatsApp par" : "Slack par" });
}
