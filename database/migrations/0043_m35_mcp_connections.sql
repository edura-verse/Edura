-- AI app connections (Edura MCP): a session of kind 'mcp' is a personal key, accepted only by /v1/mcp.
ALTER TABLE "sessions" ADD COLUMN "kind" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_kind_check" CHECK ("kind" in ('web', 'mcp'));--> statement-breakpoint
CREATE INDEX "sessions_user_kind_idx" ON "sessions" ("user_id", "kind") WHERE "revoked_at" IS NULL;--> statement-breakpoint
-- Portal staff keys: same idea on the portal's own session table.
ALTER TABLE "platform_sessions" ADD COLUMN "kind" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_sessions" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_kind_check" CHECK ("kind" in ('web', 'mcp'));
