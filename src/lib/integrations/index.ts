import "server-only";
import { getEnv } from "../env";
import { createGmailLive } from "./gmail/live";
import { createGmailMock, createNotionMock, createPaypalMock, createRazorpayMock, createSlackMock, createWhatsappMock } from "./mock/adapters";
import { createNotionLive } from "./notion/live";
import { createPaypalLive } from "./paypal/live";
import { createRazorpayLive } from "./razorpay/live";
import { createSlackLive } from "./slack/live";
import { createWhatsappLive } from "./twilio/live";
import type { Integrations } from "./types";

/**
 * The integration set for the current SWYTCH_MODE. Live adapters go through
 * Swytchcode; mock adapters use fixtures. Both satisfy the same interfaces.
 */

export function createIntegrations(mode: "live" | "mock"): Integrations {
  if (mode === "live") {
    return { mode, razorpay: createRazorpayLive(), paypal: createPaypalLive(), gmail: createGmailLive(), slack: createSlackLive(), whatsapp: createWhatsappLive(), notion: createNotionLive() };
  }
  return { mode, razorpay: createRazorpayMock(), paypal: createPaypalMock(), gmail: createGmailMock(), slack: createSlackMock(), whatsapp: createWhatsappMock(), notion: createNotionMock() };
}

let current: Integrations | undefined;

export function getIntegrations(): Integrations {
  current ??= createIntegrations(getEnv().SWYTCH_MODE);
  return current;
}

export type * from "./types";
