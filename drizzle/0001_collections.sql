CREATE TABLE "actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace" text DEFAULT 'owner' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"customer_id" text,
	"invoice_id" text,
	"what" text NOT NULL,
	"trigger" text NOT NULL,
	"rule" text NOT NULL,
	"result" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decisions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text DEFAULT 'owner' NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"customer_id" text,
	"invoice_id" text,
	"reply_id" text,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"answer" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "decisions_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text DEFAULT 'owner' NOT NULL,
	"direction" text NOT NULL,
	"channel" text NOT NULL,
	"customer_id" text,
	"invoice_id" text,
	"peer" text NOT NULL,
	"body" text NOT NULL,
	"kind" text,
	"provider_id" text,
	"thread_id" text,
	"media" jsonb,
	"status" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "replies" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text DEFAULT 'owner' NOT NULL,
	"customer_id" text NOT NULL,
	"invoice_id" text,
	"text" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"model" text NOT NULL,
	"label" text NOT NULL,
	"promised_date" date,
	"amount_paise" bigint,
	"confidence" real NOT NULL,
	"corrected_label" text,
	"corrected_date" date,
	"corrected_at" timestamp with time zone,
	"handled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"workspace" text PRIMARY KEY NOT NULL,
	"stopped" boolean DEFAULT false NOT NULL,
	"stopped_at" timestamp with time zone,
	"stopped_by" text,
	"stage_days" jsonb,
	"msme_confirmed_at" timestamp with time zone,
	"bank_rate_confirmed" text
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "language" text DEFAULT 'hinglish' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "pause_reason" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "stage" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "pause_reason" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "promised_on" date;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "terms_agreed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "workspace" text DEFAULT 'owner' NOT NULL;--> statement-breakpoint
CREATE INDEX "actions_at_idx" ON "actions" USING btree ("workspace","at");--> statement-breakpoint
CREATE INDEX "decisions_open_idx" ON "decisions" USING btree ("workspace","status","created_at");--> statement-breakpoint
CREATE INDEX "messages_peer_idx" ON "messages" USING btree ("peer","direction","at");--> statement-breakpoint
CREATE INDEX "messages_thread_idx" ON "messages" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "messages_provider_idx" ON "messages" USING btree ("provider_id");