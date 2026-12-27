import { bigint, boolean, date, index, integer, jsonb, pgEnum, pgTable, real, serial, text, timestamp } from "drizzle-orm/pg-core";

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
  name: text("name").notNull(),
  contact: text("contact").notNull().default(""),
  email: text("email").notNull().default(""),
  currency: text("currency").notNull().default("INR"),
  /** The language of the customer's last reply; reminders follow it. */
  language: text("language", { enum: ["hinglish", "english", "hindi"] }).notNull().default("hinglish"),
  /** Set when a dispute or an angry reply stops every automatic message to this customer. */
  pauseReason: text("pause_reason", { enum: ["dispute", "angry"] }),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** One row per tenant. `stopped` is the emergency stop: checked before every external call. */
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
});

export const invoices = pgTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    /** "owner" or "guest": the live demo never shares rows with the real books. */
    workspace: text("workspace").notNull().default("owner"),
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
    pauseReason: text("pause_reason", { enum: ["promise", "paid_claim", "needs_time", "unclear", "owner"] }),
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
    /** Only these two may mark money as received. */
    source: text("source", { enum: ["webhook", "owner"] }).notNull(),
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
    workspace: text("workspace").notNull().default("owner"),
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
    workspace: text("workspace").notNull().default("owner"),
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
    workspace: text("workspace").notNull().default("owner"),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    channel: text("channel", { enum: ["whatsapp", "email"] }).notNull(),
    customerId: text("customer_id"),
    invoiceId: text("invoice_id"),
    /** Phone number or email address on the other side. */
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
  workspace: text("workspace").notNull().default("owner"),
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
    workspace: text("workspace").notNull().default("owner"),
    kind: text("kind", { enum: ["unclear_reply", "confirm_payment", "part_plan", "send_final", "send_notice", "dispute", "angry", "draft_invoice", "failed_job"] }).notNull(),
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
    workspace: text("workspace").notNull().default("owner"),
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

export type SettingsRow = typeof settings.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type ReplyRow = typeof replies.$inferSelect;
export type DecisionRow = typeof decisions.$inferSelect;
export type ActionRow = typeof actions.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
