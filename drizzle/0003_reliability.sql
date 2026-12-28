CREATE TABLE "approval_links" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"approval_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bulk_plans" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"status" text DEFAULT 'preview' NOT NULL,
	"items" jsonb NOT NULL,
	"confirmed" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corrections" (
	"reply_id" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"text" text NOT NULL,
	"label" text NOT NULL,
	"read_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_slots" (
	"slot" text PRIMARY KEY NOT NULL,
	"active" text,
	"previous" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_calls" (
	"workspace" text NOT NULL,
	"provider" text NOT NULL,
	"ok_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"problem" text,
	CONSTRAINT "provider_calls_workspace_provider_pk" PRIMARY KEY("workspace","provider")
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"key" text,
	"record" jsonb NOT NULL,
	"signature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipts_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "reply_models" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trained_on" integer NOT NULL,
	"corrections" integer NOT NULL,
	"accuracy" real NOT NULL,
	"dispute_accuracy" real NOT NULL,
	"weights" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_links" ADD CONSTRAINT "approval_links_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_slots" ADD CONSTRAINT "model_slots_active_reply_models_id_fk" FOREIGN KEY ("active") REFERENCES "public"."reply_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_slots" ADD CONSTRAINT "model_slots_previous_reply_models_id_fk" FOREIGN KEY ("previous") REFERENCES "public"."reply_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bulk_plans_workspace_idx" ON "bulk_plans" USING btree ("workspace","created_at");--> statement-breakpoint
CREATE INDEX "receipts_workspace_idx" ON "receipts" USING btree ("workspace","created_at");