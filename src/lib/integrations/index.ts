import "server-only";
import { getEnv } from "../env";
import { createGmailLive } from "./gmail/live";
import { createGmailMock, createNotionMock, createPaypalMock, createRazorpayMock, createSlackMock, createTelegramMock, createWhatsappMock } from "./mock/adapters";
import { createNotionLive } from "./notion/live";
import { createPaypalLive } from "./paypal/live";
import { createRazorpayLive } from "./razorpay/live";
import { createSlackLive } from "./slack/live";
import { createTelegramLive } from "./telegram/live";
import { createWhatsappLive } from "./twilio/live";
import { tenantId } from "../tenant";
import type { Integrations } from "./types";

/**
 * The integration set for the current SWYTCH_MODE. Live adapters go through
 * Swytchcode; mock adapters use fixtures. Both satisfy the same interfaces.
 */

export function createIntegrations(mode: "live" | "mock"): Integrations {
  if (mode === "live") {
    return { mode, razorpay: createRazorpayLive(), paypal: createPaypalLive(), gmail: createGmailLive(), slack: createSlackLive(), whatsapp: createWhatsappLive(), telegram: createTelegramLive(), notion: createNotionLive() };
  }
  return { mode, razorpay: createRazorpayMock(), paypal: createPaypalMock(), gmail: createGmailMock(), slack: createSlackMock(), whatsapp: createWhatsappMock(), telegram: createTelegramMock(), notion: createNotionMock() };
}

/** One set per shop: adapters remember label, channel and ledger ids, which belong to that shop's accounts. */
const sets = new Map<string, Integrations>();

export function getIntegrations(): Integrations {
  const id = tenantId();
  const set = sets.get(id) ?? createIntegrations(getEnv().SWYTCH_MODE);
  sets.set(id, set);
  return set;
}

/** After a shop connects another account: ids remembered from the old one are wrong. */
export function forgetIntegrations(): void {
  sets.delete(tenantId());
}

export type * from "./types";
