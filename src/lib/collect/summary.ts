import "server-only";
import type { Db } from "../db/client";
import type { Integrations } from "../integrations/types";
import { recordAction } from "./books";
import { getHome, summaryText } from "./home";
import { dayKey } from "./schedule";
import { isConnected } from "../store/connections";
import { currentShop } from "../tenant";
import { chatWithOwner, SendError, StoppedError } from "./send";
import { STOP_ID } from "../guardrails/stop";

/** Morning summary in the owner's chat (Telegram, or WhatsApp inside its 24-hour window), else in the team's Slack channel. */
export async function sendSummary(db: Db, io: Integrations, key: string, now: Date): Promise<void> {
  // Held back by the emergency stop until another day: old news.
  if (!key.endsWith(dayKey(now))) return;
  const text = summaryText(await getHome(db, now), currentShop().name);
  const direct = await chatWithOwner(db, io, text, now);
  const arrived = direct !== null && !direct.error;
  // The same numbers are on the home screen, so a shop without Slack misses nothing.
  if (!arrived && !(await isConnected("slack", db))) return;
  const r = arrived ? null : await io.slack.postOps(text);
  if (r && !r.ok) {
    if (r.error.policyId === STOP_ID) throw new StoppedError(r.error);
    throw new SendError(r.error);
  }
  await recordAction(db, {}, { what: "Subah ka hisaab bheja", trigger: "Roz 9 baje", rule: "6 line ya kam", result: !arrived ? "Slack par" : direct.channel === "telegram" ? "Telegram par" : "WhatsApp par" });
}
