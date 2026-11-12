CREATE TABLE "platform_login_challenges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"staff_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"email_verified_at" timestamp with time zone,
	"pending_totp_enc" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_staff" ALTER COLUMN "totp_secret_enc" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_login_challenges" ADD CONSTRAINT "platform_login_challenges_staff_id_platform_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."platform_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Internal portal only (see 0023): the school-facing runtime role never reads sign-in challenges.
REVOKE ALL ON platform_login_challenges FROM app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_login_challenges TO app_platform;
