import { bigint, boolean, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, real, serial, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Bahi's books. This database is the source of truth; Notion is an optional copy.
 * Money is always in minor units (paise for INR, cents for USD). "Overdue" is never stored:
 * it is worked out from dueOn (see toInvoice in src/lib/store/invoices.ts).
 */

export const invoiceStatus = pgEnum("invoice_status", ["draft", "awaiting_approval", "sent", "part_paid", "paid", "disputed", "cancelled"]);
export type StoredInvoiceStatus = (typeof invoiceStatus.enumValues)[number];

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const customers = pgTable("customers", {
  id: text("id").primaryKey(),
  workspace: text("workspace").notNull(),
  name: text("name").notNull(),
  contact: text("contact").notNull().default(""),
  email: text("email").notNull().default(""),
  /** WhatsApp number with country code. */
  phone: text("phone"),
  city: text("city").notNull().default(""),
  /** How the owner says the name ("Sharma ji"). */
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  /** PayPal account that receives the invoice, when it is not `email`. */
  paypalEmail: text("paypal_email"),
  currency: text("currency", { enum: ["INR", "USD"] }).notNull().default("INR"),
  /** The language of the customer's last reply; reminders follow it. */
  language: text("language", { enum: ["hinglish", "english", "hindi"] }).notNull().default("hinglish"),
  /** Set when a dispute or an angry reply stops every automatic message to this customer. */
  pauseReason: text("pause_reason", { enum: ["dispute", "angry"] }),
  createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [index("customers_workspace_idx").on(t.workspace, t.name)]);

/** One row per shop. `stopped` is the emergency stop: checked before every external call. */
export const settings = pgTable("settings", {
  workspace: text("workspace").primaryKey(),
  stopped: boolean("stopped").notNull().default(false),
  stoppedAt: at("stopped_at"),
  stoppedBy: text("stopped_by"),
  /** Days after the due date for each stage; null = DEFAULT_STAGE_DAYS. */
  stageDays: jsonb("stage_days"),
  /** The owner confirmed the business may charge MSMED interest. */
  msmeConfirmedAt: at("msme_confirmed_at"),
  /** The bank rate the owner confirmed, as "2026-12-04:6.25". A new rate needs a new yes. */
  bankRateConfirmed: text("bank_rate_confirmed"),
  /** The shop's own limits; null = the install's default. Never above LIMITS in src/lib/limits.ts. */
  approvalInr: integer("approval_inr"),
  refundInr: integer("refund_inr"),
  /** The owner agreed that corrected replies, with names, numbers and amounts replaced, may train the reply model. */
  trainingConsentAt: at("training_consent_at"),
});

/** A business. Its id is the tenant id everywhere: in every row, on every Swytchcode call, in every policy. */
export const shops = pgTable("shops", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  city: text("city").notNull().default(""),
  gstin: text("gstin"),
  /** Slack channel for updates and alerts, and the one for approvals. */
  slackOps: text("slack_ops").notNull().default("bahi-ops"),
  slackApprovals: text("slack_approvals").notNull().default("approvals"),
  /** Checks this shop's Razorpay webhooks. Encrypted with the app secret. */
  webhookSecret: text("webhook_secret"),
  /** 1 to 4 while the shop is being set up, then null. */
  onboardingStep: integer("onboarding_step"),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** Who works where. One person belongs to one shop. */
export const members = pgTable(
  "members",
  {
    userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
    shopId: text("shop_id").notNull().references(() => shops.id),
    role: text("role", { enum: ["owner", "staff"] }).notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("members_shop_idx").on(t.shopId)],
);

/** A one-time link that lets someone join a shop as staff. Only its hash is stored. */
export const invites = pgTable("invites", {
  tokenHash: text("token_hash").primaryKey(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
});

/** What the shop has connected, for quick reads. Swytchcode holds the account itself and has the last word. */
export const connections = pgTable(
  "connections",
  {
    workspace: text("workspace").notNull(),
    provider: text("provider").notNull(),
    status: text("status", { enum: ["pending", "connected"] }).notNull(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspace, t.provider] })],
);

/** Run history (a RunRecord each, src/lib/run-record.ts). */
export const runs = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    startedAt: at("started_at").notNull(),
    record: jsonb("record").notNull(),
  },
  (t) => [index("runs_workspace_idx").on(t.workspace, t.startedAt)],
);

// Better Auth's own tables (names and fields are fixed by the library).
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});
export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: at("expires_at").notNull(),
  token: text("token").notNull().unique(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});
export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: at("access_token_expires_at"),
  refreshTokenExpiresAt: at("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});
export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: at("expires_at").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const invoices = pgTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    /** The shop these rows belong to. No default anywhere: a write without a shop must not compile. */
    workspace: text("workspace").notNull(),
    customerId: text("customer_id").notNull().references(() => customers.id),
    description: text("description").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    paidPaise: bigint("paid_paise", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("INR"),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    acceptedOn: date("accepted_on", { mode: "string" }),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    status: invoiceStatus("status").notNull().default("draft"),
    /** Sent to the provider with every link; also how a lost reply is looked up. */
    referenceId: text("reference_id").notNull().unique(),
    /** Same client, amount, work and day = same intent. */
    intentKey: text("intent_key").notNull(),
    provider: text("provider", { enum: ["razorpay", "paypal"] }).notNull(),
    /** plink_... for Razorpay, INV2-... for PayPal. */
    providerId: text("provider_id"),
    payUrl: text("pay_url"),
    paidOn: date("paid_on", { mode: "string" }),
    lastReminderOn: date("last_reminder_on", { mode: "string" }),
    /** Last escalation stage that went out. */
    stage: text("stage", { enum: ["polite", "firm", "final", "notice"] }),
    /** Why automatic reminders wait. Ends by itself after promisedOn, or when the owner decides. */
    pauseReason: text("pause_reason", { enum: ["promise", "paid_claim", "needs_time", "unclear", "owner", "broken"] }),
    /** The customer's promised date (or the next part of an approved plan). Followed up the day after. */
    promisedOn: date("promised_on", { mode: "string" }),
    /** Approved part-payment plan: [{ dueOn, amountPaise }]. */
    plan: jsonb("plan"),
    /** True when dueOn was agreed with the customer in writing (MSMED Act deadline). */
    termsAgreed: boolean("terms_agreed").notNull().default(false),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("invoices_workspace_idx").on(t.workspace, t.issuedOn), index("invoices_intent_idx").on(t.workspace, t.intentKey)],
);

export const payments = pgTable(
  "payments",
  {
    /** The provider's payment id, so one payment can never be counted twice. */
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id").notNull().references(() => invoices.id),
    provider: text("provider").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    refundedPaise: bigint("refunded_paise", { mode: "number" }).notNull().default(0),
    method: text("method"),
    /** What may mark money as received: a signed webhook, the hourly check with Razorpay, or the owner. */
    source: text("source", { enum: ["webhook", "check", "owner"] }).notNull(),
    paidAt: at("paid_at").notNull(),
  },
  (t) => [index("payments_invoice_idx").on(t.invoiceId)],
);

export const events = pgTable(
  "events",
  {
    /** The provider's event id (x-razorpay-event-id); a repeat is ignored. */
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    type: text("type").notNull(),
    invoiceId: text("invoice_id"),
    payload: jsonb("payload").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("events_type_idx").on(t.type, t.createdAt)],
);

export const approvals = pgTable(
  "approvals",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    status: text("status", { enum: ["pending", "approved", "denied", "expired"] }).notNull(),
    createdAt: at("created_at").notNull(),
    expiresAt: at("expires_at").notNull(),
    /** The full ApprovalRecord (src/lib/guardrails/approvals.ts). */
    record: jsonb("record").notNull(),
  },
  (t) => [index("approvals_status_idx").on(t.status, t.createdAt)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: serial("id").primaryKey(),
    workspace: text("workspace").notNull(),
    kind: text("kind").notNull(),
    /** One open job per thing to do. */
    key: text("key").notNull().unique(),
    payload: jsonb("payload").notNull(),
    status: text("status", { enum: ["queued", "done", "failed"] }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    runAt: at("run_at").notNull().defaultNow(),
    lastError: text("last_error"),
  },
  (t) => [index("jobs_due_idx").on(t.status, t.runAt)],
);

/** Every collections message in or out. The id is the provider's (or the reminder key), so a repeat is ignored. */
export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    channel: text("channel", { enum: ["telegram", "whatsapp", "email"] }).notNull(),
    customerId: text("customer_id"),
    invoiceId: text("invoice_id"),
    /** Phone number, email address or Telegram chat on the other side. */
    peer: text("peer").notNull(),
    body: text("body").notNull(),
    /** Outgoing: the stage or kind of message. */
    kind: text("kind"),
    /** Provider's id for an outgoing message, and the Gmail thread, to match replies and receipts. */
    providerId: text("provider_id"),
    threadId: text("thread_id"),
    media: jsonb("media"),
    status: text("status", { enum: ["sending", "sent", "failed", "received"] }).notNull(),
    at: at("at").notNull().defaultNow(),
  },
  (t) => [index("messages_peer_idx").on(t.peer, t.direction, t.at), index("messages_thread_idx").on(t.threadId), index("messages_provider_idx").on(t.providerId)],
);

/** What Bahi understood from a reply, and what the owner said it really was (labelled data for Phase 3). */
export const replies = pgTable("replies", {
  /** The incoming message's id. */
  id: text("id").primaryKey(),
  workspace: text("workspace").notNull(),
  customerId: text("customer_id").notNull(),
  invoiceId: text("invoice_id"),
  text: text("text").notNull(),
  receivedAt: at("received_at").notNull(),
  model: text("model").notNull(),
  label: text("label").notNull(),
  promisedDate: date("promised_date", { mode: "string" }),
  amountPaise: bigint("amount_paise", { mode: "number" }),
  confidence: real("confidence").notNull(),
  correctedLabel: text("corrected_label"),
  correctedDate: date("corrected_date", { mode: "string" }),
  correctedAt: at("corrected_at"),
  /** Everything the label calls for was done; until then a retry picks it up again. */
  handled: boolean("handled").notNull().default(false),
});

/** Things only the owner may decide. */
export const decisions = pgTable(
  "decisions",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    kind: text("kind", { enum: ["unclear_reply", "confirm_payment", "part_plan", "send_final", "send_notice", "dispute", "angry", "draft_invoice", "failed_job", "broken_promises", "mismatch"] }).notNull(),
    /** One open question per thing. */
    key: text("key").notNull().unique(),
    customerId: text("customer_id"),
    invoiceId: text("invoice_id"),
    replyId: text("reply_id"),
    title: text("title").notNull(),
    detail: text("detail").notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: text("status", { enum: ["open", "done"] }).notNull().default("open"),
    answer: text("answer"),
    createdAt: at("created_at").notNull().defaultNow(),
    decidedAt: at("decided_at"),
  },
  (t) => [index("decisions_open_idx").on(t.workspace, t.status, t.createdAt)],
);

/** Every action the collections agent took or held back, with its "Why?" line. */
export const actions = pgTable(
  "actions",
  {
    id: serial("id").primaryKey(),
    workspace: text("workspace").notNull(),
    at: at("at").notNull().defaultNow(),
    customerId: text("customer_id"),
    invoiceId: text("invoice_id"),
    what: text("what").notNull(),
    trigger: text("trigger").notNull(),
    rule: text("rule").notNull(),
    result: text("result").notNull(),
  },
  (t) => [index("actions_at_idx").on(t.workspace, t.at)],
);

/** Proof of one attack, action or payment (src/lib/receipts.ts). The page opens for anyone with the id, so the record holds nothing private. */
export const receipts = pgTable(
  "receipts",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    /** One receipt per thing, when it has a key (a payment id). */
    key: text("key").unique(),
    record: jsonb("record").notNull(),
    /** Made with the app secret over the record, so a changed record shows. */
    signature: text("signature").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("receipts_workspace_idx").on(t.workspace, t.createdAt)],
);

/** One-time links to an approval. Only the hash of the link is stored. */
export const approvalLinks = pgTable("approval_links", {
  tokenHash: text("token_hash").primaryKey(),
  workspace: text("workspace").notNull(),
  approvalId: text("approval_id").notNull().references(() => approvals.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
});

/** Every stopped or suspicious attempt the owner is told about by email. Written before the email goes out; see src/lib/guardrails/alerts.ts. */
export const alerts = pgTable(
  "alerts",
  {
    id: text("id").primaryKey(),
    /** The shop whose owner is told. */
    workspace: text("workspace").notNull(),
    /** It happened on the public demo pages, not in this shop's books. */
    visitor: boolean("visitor").notNull().default(false),
    what: text("what").notNull(),
    rule: text("rule").notNull(),
    by: text("by", { enum: ["swytchcode", "bahi"] }).notNull(),
    exitCode: integer("exit_code"),
    reason: text("reason").notNull(),
    /** Where the words that set it off came from, and the words, cleaned. */
    source: text("source").notNull(),
    input: text("input").notNull().default(""),
    times: integer("times").notNull().default(1),
    at: at("at").notNull().defaultNow(),
    /** Taken by a sender; free again after a few minutes if it did not finish. */
    claimedAt: at("claimed_at"),
    emailedAt: at("emailed_at"),
  },
  (t) => [index("alerts_waiting_idx").on(t.workspace, t.emailedAt), index("alerts_rule_idx").on(t.workspace, t.rule, t.at)],
);
export type AlertRow = typeof alerts.$inferSelect;

/** Which Telegram chat belongs to whom. No customer = the owner. */
export const chats = pgTable(
  "chats",
  {
    workspace: text("workspace").notNull(),
    chatId: text("chat_id").notNull(),
    customerId: text("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    /** What the person calls themselves on Telegram, so the owner can see who joined. */
    name: text("name").notNull().default(""),
    linkedAt: at("linked_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspace, t.chatId] })],
);

/** One-time codes that join a chat to a person. Only the hash is stored. */
export const chatLinks = pgTable("chat_links", {
  codeHash: text("code_hash").primaryKey(),
  workspace: text("workspace").notNull(),
  customerId: text("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
  usedBy: text("used_by"),
});

/** A bulk action the owner looks at first. Only the confirmed items are ever queued. */
export const bulkPlans = pgTable(
  "bulk_plans",
  {
    id: text("id").primaryKey(),
    workspace: text("workspace").notNull(),
    status: text("status", { enum: ["preview", "confirmed", "dropped"] }).notNull().default("preview"),
    items: jsonb("items").notNull(),
    /** Invoice ids the owner confirmed. */
    confirmed: jsonb("confirmed").$type<string[]>(),
    createdAt: at("created_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
  },
  (t) => [index("bulk_plans_workspace_idx").on(t.workspace, t.createdAt)],
);

/** Corrected replies with the private parts already replaced. Written only with the owner's consent, deleted when it ends. */
export const corrections = pgTable("corrections", {
  replyId: text("reply_id").primaryKey(),
  workspace: text("workspace").notNull(),
  text: text("text").notNull(),
  label: text("label").notNull(),
  readAs: text("read_as").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** Reply models trained by ml/retrain.ts, with their score on the held-out replies. */
export const replyModels = pgTable("reply_models", {
  id: text("id").primaryKey(),
  createdAt: at("created_at").notNull().defaultNow(),
  trainedOn: integer("trained_on").notNull(),
  corrections: integer("corrections").notNull(),
  accuracy: real("accuracy").notNull(),
  disputeAccuracy: real("dispute_accuracy").notNull(),
  weights: jsonb("weights").notNull(),
});

/** Which model answers in each place, and the one before it for a rollback. Null = what Bahi came with. */
export const modelSlots = pgTable("model_slots", {
  slot: text("slot", { enum: ["first", "backup"] }).primaryKey(),
  active: text("active").references(() => replyModels.id),
  previous: text("previous").references(() => replyModels.id),
  changedAt: at("changed_at").notNull().defaultNow(),
});

/** The last good and the last failed call per provider, for the status page. */
export const providerCalls = pgTable(
  "provider_calls",
  {
    workspace: text("workspace").notNull(),
    provider: text("provider").notNull(),
    okAt: at("ok_at"),
    failedAt: at("failed_at"),
    /** ExecError kind of the last failure. */
    problem: text("problem"),
  },
  (t) => [primaryKey({ columns: [t.workspace, t.provider] })],
);

export type ChatRow = typeof chats.$inferSelect;
export type ReceiptRow = typeof receipts.$inferSelect;
export type BulkPlanRow = typeof bulkPlans.$inferSelect;
export type ShopRow = typeof shops.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type ReplyRow = typeof replies.$inferSelect;
export type DecisionRow = typeof decisions.$inferSelect;
export type ActionRow = typeof actions.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
