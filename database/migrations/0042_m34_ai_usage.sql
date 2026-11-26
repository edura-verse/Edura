-- Central AI provider (Amazon Bedrock): what was asked of the model and the estimated cost, one
-- counter row per UTC day, feature and model. Never a question or an answer.
CREATE TABLE "ai_usage" (
	"day" date NOT NULL,
	"feature" text NOT NULL,
	"model" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"cache_hits" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"blocked" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_day_feature_model_pk" PRIMARY KEY("day","feature","model")
);
--> statement-breakpoint
-- AI usage counters (platform/ai): platform data with no tenant column, so no tenant policy. The API
-- (runtime role) adds to today's row; Edura's internal portal (platform role) reads. Neither deletes.
-- Supabase projects that switch row-level security on for every new table would otherwise leave the
-- runtime role unable to count, so it is switched off explicitly (a no-op elsewhere).
ALTER TABLE "ai_usage" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE DELETE ON "ai_usage" FROM app_runtime, app_platform;
