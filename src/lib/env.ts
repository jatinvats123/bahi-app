import "server-only";
import { z } from "zod";

/**
 * Server environment, validated with zod. Read it only through getEnv().
 * Empty strings count as "not set" so a copied .env.example works as-is.
 * Error messages name the variable and the fix, never the secret value.
 */

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(blankToUndefined, z.string().optional());
const withDefault = (fallback: string) => z.preprocess(blankToUndefined, z.string().default(fallback));
const inr = (fallback: number) =>
  z.preprocess(
    blankToUndefined,
    z.coerce.number({ error: "must be a whole rupee amount, e.g. 50000" }).int("must be a whole rupee amount").positive("must be greater than 0").default(fallback),
  );
const phone = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/^whatsapp:/i, "").replace(/[\s()-]/g, "") : v),
  z.preprocess(blankToUndefined, z.string().regex(/^\+[1-9]\d{7,14}$/, "must be a full number like +919812345678").optional()),
);
const channel = (fallback: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/^#/, "") : v),
    z.preprocess(blankToUndefined, z.string().regex(/^[a-z0-9._-]+$/, "must be a Slack channel name like bahi-ops").default(fallback)),
  );

export const EnvSchema = z
  .object({
    /**
     * 1 = public demo, safe to expose: recorded runs on mock data whatever else is set (see
     * lockForPublicDemo). Off by default.
     */
    DEMO_PUBLIC: z
      .preprocess(
        (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
        z.preprocess(blankToUndefined, z.enum(["1", "true", "0", "false"], { error: 'must be "1" (public demo) or "0"' }).default("0")),
      )
      .transform((v) => v === "1" || v === "true"),

    GEMINI_API_KEY: optionalString,
    GEMINI_API_KEY_BACKUP: optionalString,
    /** Comma-separated model ids, tried in order (defaults in src/lib/agent/defaults.ts). */
    GEMINI_MODEL: optionalString,
    GROQ_API_KEY: optionalString,
    /** Comma-separated model ids, tried in order. */
    GROQ_MODEL: optionalString,

    /**
     * live (default): the agent runs for real (model + SWYTCH_MODE adapters).
     * replay: POST /api/runs plays a recorded live run from fixtures/runs/ (demo safety net, e2e).
     */
    AGENT_MODE: z.preprocess(blankToUndefined, z.enum(["live", "replay"], { error: 'must be "live" or "replay"' }).default("live")),
    /** Replay playback speed (1 = recorded pace with long waits trimmed; e2e uses more). */
    REPLAY_SPEED: z.preprocess(blankToUndefined, z.coerce.number({ error: "must be a number like 1" }).min(0.25).max(50).default(1)),

    SWYTCH_MODE: z.preprocess(blankToUndefined, z.enum(["live", "mock"], { error: 'must be "live" or "mock"' }).default("mock")),
    /** Absolute path to the swytchcode binary. Optional; auto-detected from the global npm install. */
    SWYTCHCODE_BIN: optionalString,
    /** Folder holding .swytchcode/. Defaults to the process working directory (the repo root). */
    SWYTCHCODE_PROJECT_DIR: optionalString,
    /** The Swytchcode plan of this install: how many shops may connect accounts (PLAN_SHOPS). */
    SWYTCHCODE_PLAN: z.preprocess(blankToUndefined, z.enum(["free", "pro", "business"], { error: 'must be "free", "pro" or "business"' }).default("free")),
    SWYTCH_TIMEOUT_MS: z.preprocess(blankToUndefined, z.coerce.number().int().min(1000).max(300_000).default(45_000)),

    APPROVAL_THRESHOLD_INR: inr(50_000),
    REFUND_BLOCK_THRESHOLD_INR: inr(10_000),
    /** How long a held invoice waits for the owner's decision before it expires. */
    APPROVAL_TIMEOUT_SEC: z.preprocess(blankToUndefined, z.coerce.number().int().min(15).max(3600).default(300)),
    /**
     * desk (default): Swytchcode blocks large amounts until Bahi's approval desk stamps them.
     * native: Swytchcode REQUIRES_APPROVAL (needs a Swytchcode Business plan).
     */
    APPROVAL_MODE: z.preprocess(
      (v) => (v === "gate" ? "desk" : v === "swytchcode" ? "native" : v),
      z.preprocess(blankToUndefined, z.enum(["desk", "native"], { error: 'must be "desk" or "native"' }).default("desk")),
    ),

    /** Postgres. Blank = embedded Postgres in data/pg (one process only). */
    DATABASE_URL: optionalString,

    /** Razorpay key id, only to prove it is a test key. The secret goes to `swy auth connect`, never here. */
    RAZORPAY_KEY_ID: z.preprocess(blankToUndefined, z.string().startsWith("rzp_test_", "must be a TEST key (rzp_test_...); Bahi refuses live keys").optional()),
    RAZORPAY_WEBHOOK_SECRET: optionalString,

    /** 1 = open /live to visitors: real Swytchcode calls, test keys, fixed recipients, capped runs. */
    LIVE_GUEST: z.preprocess(blankToUndefined, z.enum(["1", "0"], { error: 'must be "1" or "0"' }).default("0")).transform((v) => v === "1"),
    GUEST_RUNS_PER_IP: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(100).default(5)),
    GUEST_RUNS_PER_DAY: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(10_000).default(100)),
    /** /attack: runs one visitor and everyone together may start in 24 hours, and how often a real model may read the photo or voice note. */
    ATTACK_RUNS_PER_IP: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(1_000).default(80)),
    ATTACK_RUNS_PER_DAY: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(20_000).default(1_500)),
    ATTACK_MODEL_READS_PER_DAY: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(500).default(6)),
    /** Signs sessions and encrypts webhook secrets. Blank = made once and kept in data/auth-secret. */
    AUTH_SECRET: z.preprocess(blankToUndefined, z.string().min(32, "must be 32 characters or more").optional()),

    /** WhatsApp through Twilio. The token here only checks webhook signatures and opens media; sending uses `swy auth connect twilio`. */
    TWILIO_ACCOUNT_SID: z.preprocess(blankToUndefined, z.string().regex(/^AC[0-9a-f]{32}$/i, "must start with AC and have 34 characters").optional()),
    TWILIO_AUTH_TOKEN: optionalString,
    /** The WhatsApp sender, e.g. +14155238886 (Twilio sandbox). */
    TWILIO_WHATSAPP_FROM: phone,
    /** Approved template used outside WhatsApp's 24-hour window: {{1}} name, {{2}} amount, {{3}} invoice, {{4}} link. */
    TWILIO_REMINDER_TEMPLATE_SID: z.preprocess(blankToUndefined, z.string().regex(/^HX[0-9a-f]{32}$/i, "must start with HX").optional()),
    /** Optional templates for the same moment: the bill itself, and an approval ({{1}} client, {{2}} amount, {{3}} reason, {{4}} link). */
    TWILIO_INVOICE_TEMPLATE_SID: z.preprocess(blankToUndefined, z.string().regex(/^HX[0-9a-f]{32}$/i, "must start with HX").optional()),
    TWILIO_APPROVAL_TEMPLATE_SID: z.preprocess(blankToUndefined, z.string().regex(/^HX[0-9a-f]{32}$/i, "must start with HX").optional()),
    /** Optional: thanks for a payment ({{1}} name, {{2}} amount, {{3}} invoice, {{4}} receipt link). */
    TWILIO_RECEIPT_TEMPLATE_SID: z.preprocess(blankToUndefined, z.string().regex(/^HX[0-9a-f]{32}$/i, "must start with HX").optional()),
    /** The owner's own WhatsApp number. Only this number may give Bahi orders there. */
    OWNER_WHATSAPP: phone,

    /** Telegram bot (from @BotFather). Sending uses `swy auth connect telegram`; the token here checks webhooks and opens photos. */
    TELEGRAM_BOT_TOKEN: z.preprocess(blankToUndefined, z.string().trim().regex(/^\d{5,15}:[\w-]{30,60}$/, "must look like 123456789:AA... from @BotFather").optional()),

    /** Our own reply model (docs in ml/README.md). Blank, down or unsure = the usual model. */
    REPLY_MODEL_URL: z.preprocess(blankToUndefined, z.url({ error: "must be a URL like http://localhost:8080/v1" }).optional()),
    REPLY_MODEL_NAME: withDefault("bahi-reply"),
    REPLY_MODEL_KEY: optionalString,
    /** Below this confidence the usual model is asked instead. */
    REPLY_MODEL_MIN: z.preprocess(blankToUndefined, z.coerce.number().min(0).max(1).default(0.75)),
    /** Niyam's HTTP API (GST circulars), reached through Swytchcode. Blank = no GST lookup. */
    NIYAM_URL: z.preprocess(blankToUndefined, z.url({ error: "must be a URL like http://localhost:8000" }).optional()),

    NOTION_PARENT_PAGE_ID: optionalString,
    NOTION_LEDGER_DATABASE_ID: optionalString,
    /** Optional: the ledger's data source id. Resolved from the database when unset. */
    NOTION_LEDGER_DATA_SOURCE_ID: optionalString,
    SLACK_OPS_CHANNEL: channel("bahi-ops"),
    SLACK_APPROVALS_CHANNEL: channel("approvals"),
    /** Complaints, suspicious mail and blocked actions. Blank = same as SLACK_OPS_CHANNEL. */
    SLACK_ALERTS_CHANNEL: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().replace(/^#/, "") : v),
      z.preprocess(blankToUndefined, z.string().regex(/^[a-z0-9._-]+$/, "must be a Slack channel name like bahi-alerts").optional()),
    ),

    BUSINESS_NAME: withDefault("DukaanSetu"),
    /** Where the owner opens Bahi (used in Slack approval links). */
    BAHI_PUBLIC_URL: z.preprocess(blankToUndefined, z.url({ error: "must be a URL like http://localhost:3000" }).default("http://localhost:3000")),
    BUSINESS_EMAIL: z.preprocess(blankToUndefined, z.email({ error: "must be an email address" }).optional()),
    PAYPAL_CURRENCY: z.preprocess(blankToUndefined, z.enum(["INR", "USD"], { error: 'must be "INR" or "USD"' }).default("INR")),
    /** Only used when PAYPAL_CURRENCY=USD: rupees per dollar for the sandbox invoice amount. */
    DEMO_INR_PER_USD: z.preprocess(blankToUndefined, z.coerce.number({ error: "must be a number like 83" }).positive().default(83)),
    /** Email address of the PayPal sandbox business (merchant) account. */
    PAYPAL_MERCHANT_EMAIL: z.preprocess(blankToUndefined, z.email({ error: "must be an email address" }).optional()),
  })
  .superRefine((env, ctx) => {
    if (env.REFUND_BLOCK_THRESHOLD_INR > env.APPROVAL_THRESHOLD_INR * 10) {
      ctx.addIssue({
        code: "custom",
        path: ["REFUND_BLOCK_THRESHOLD_INR"],
        message: "looks too high compared to APPROVAL_THRESHOLD_INR; refunds should be the stricter guardrail",
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {
  constructor(readonly issues: string[]) {
    super(`Bahi config problem in .env.local:\n${issues.map((i) => `  - ${i}`).join("\n")}\nSee .env.example for every variable.`);
    this.name = "EnvError";
  }
}

/**
 * DEMO_PUBLIC=1 wins over the rest of the environment: recorded runs (no model is ever called)
 * against mock integrations (no Swytchcode, PayPal, Gmail, Slack or Notion call), with
 * model keys and live ids dropped. It is decided here on the server, so nothing a visitor sends
 * can switch it off.
 */
function lockForPublicDemo(env: Env): Env {
  if (!env.DEMO_PUBLIC) return env;
  return {
    ...env,
    AGENT_MODE: "replay",
    SWYTCH_MODE: "mock",
    LIVE_GUEST: false,
    DATABASE_URL: undefined,
    RAZORPAY_WEBHOOK_SECRET: undefined,
    GEMINI_API_KEY: undefined,
    GEMINI_API_KEY_BACKUP: undefined,
    GROQ_API_KEY: undefined,
    REPLY_MODEL_URL: undefined,
    NIYAM_URL: undefined,
    SWYTCHCODE_BIN: undefined,
    SWYTCHCODE_PROJECT_DIR: undefined,
    NOTION_PARENT_PAGE_ID: undefined,
    NOTION_LEDGER_DATABASE_ID: undefined,
    NOTION_LEDGER_DATA_SOURCE_ID: undefined,
    BUSINESS_EMAIL: undefined,
    TWILIO_ACCOUNT_SID: undefined,
    TWILIO_AUTH_TOKEN: undefined,
    OWNER_WHATSAPP: undefined,
    TELEGRAM_BOT_TOKEN: undefined,
    PAYPAL_MERCHANT_EMAIL: undefined,
  };
}

/** Parse an env-like object. Exported for tests; app code uses getEnv(). */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (result.success) return lockForPublicDemo(result.data);
  throw new EnvError(result.error.issues.map((i) => `${i.path.join(".") || "env"}: ${i.message}`));
}

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
