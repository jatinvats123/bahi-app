CREATE TABLE "alerts" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"visitor" boolean DEFAULT false NOT NULL,
	"what" text NOT NULL,
	"rule" text NOT NULL,
	"by" text NOT NULL,
	"exit_code" integer,
	"reason" text NOT NULL,
	"source" text NOT NULL,
	"input" text DEFAULT '' NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"emailed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "alerts_waiting_idx" ON "alerts" USING btree ("workspace","emailed_at");--> statement-breakpoint
CREATE INDEX "alerts_rule_idx" ON "alerts" USING btree ("workspace","rule","at");