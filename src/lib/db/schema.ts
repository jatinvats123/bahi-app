import { bigint, date, index, integer, jsonb, pgEnum, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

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
  createdAt: at("created_at").notNull().defaultNow(),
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

export type CustomerRow = typeof customers.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
