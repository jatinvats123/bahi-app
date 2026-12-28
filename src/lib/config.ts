import "server-only";
import { DEFAULT_GEMINI_MODELS, DEFAULT_GROQ_MODELS } from "./agent/defaults";
import { getEnv } from "./env";
import { currentShop } from "./tenant";

/**
 * Non-secret configuration that is safe to pass to client components.
 * Secrets never leave the server: only whether a key is present.
 */
export interface PublicConfig {
  mode: "live" | "mock";
  /** replay = runs are recorded live runs played back (fixtures/runs), labelled as such. */
  agentMode: "live" | "replay";
  /** DEMO_PUBLIC=1: recorded runs on mock data, shown with a banner on every page. */
  publicDemo: boolean;
  businessName: string;
  businessEmail: string | null;
  approvalThresholdInr: number;
  refundBlockThresholdInr: number;
  slackOpsChannel: string;
  slackApprovalsChannel: string;
  /** model: the effective comma-separated chain (env value or the default). */
  models: { gemini: { configured: boolean; backupKey: boolean; model: string }; groq: { configured: boolean; model: string } };
  notion: { ledgerConfigured: boolean };
  swytch: { paypalCurrency: "INR" | "USD"; inrPerUsd: number };
}

export function getPublicConfig(): PublicConfig {
  const env = getEnv();
  const shop = currentShop();
  return {
    mode: env.SWYTCH_MODE,
    agentMode: env.AGENT_MODE,
    publicDemo: env.DEMO_PUBLIC,
    businessName: shop.name,
    // The public demo has only the made-up owner of the sample shop, and names nobody.
    businessEmail: env.DEMO_PUBLIC ? null : shop.email,
    approvalThresholdInr: shop.approvalThresholdInr,
    refundBlockThresholdInr: shop.refundBlockThresholdInr,
    slackOpsChannel: shop.slackOps,
    slackApprovalsChannel: shop.slackApprovals,
    models: {
      gemini: { configured: Boolean(env.GEMINI_API_KEY), backupKey: Boolean(env.GEMINI_API_KEY_BACKUP), model: env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODELS },
      groq: { configured: Boolean(env.GROQ_API_KEY), model: env.GROQ_MODEL ?? DEFAULT_GROQ_MODELS },
    },
    notion: { ledgerConfigured: Boolean(env.NOTION_LEDGER_DATABASE_ID || env.NOTION_LEDGER_DATA_SOURCE_ID) },
    swytch: { paypalCurrency: env.PAYPAL_CURRENCY, inrPerUsd: env.DEMO_INR_PER_USD },
  };
}
