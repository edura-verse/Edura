CREATE TABLE "platform_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"staff_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip" text,
	"user_agent" text,
	CONSTRAINT "platform_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"payment_contact" text,
	"payment_instructions" text,
	"payment_qr" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "platform_settings_one_row" CHECK ("platform_settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "platform_staff" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" text NOT NULL,
	"display_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"totp_secret_enc" text NOT NULL,
	"last_used_step" integer DEFAULT -1 NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_staff_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	CONSTRAINT "quote_lines_quote_id_student_user_id_pk" PRIMARY KEY("quote_id","student_user_id"),
	CONSTRAINT "quote_lines_student_key" UNIQUE("institution_id","student_user_id")
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"number" integer NOT NULL,
	"status" text NOT NULL,
	"enrollment_minor" integer NOT NULL,
	"monthly_minor" integer NOT NULL,
	"priced_on" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"forwarded_by" uuid,
	"forwarded_at" timestamp with time zone,
	"returned_reason" text,
	"returned_by" text,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"payment_reference" text,
	"payment_note" text,
	CONSTRAINT "quotes_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "quotes_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "quotes_tenant_number_key" UNIQUE("institution_id","number"),
	CONSTRAINT "quotes_status" CHECK ("quotes"."status" in ('awaiting_owner', 'submitted', 'returned', 'approved')),
	CONSTRAINT "quotes_returned_by" CHECK ("quotes"."returned_by" is null or "quotes"."returned_by" in ('owner', 'edura'))
);
--> statement-breakpoint
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_staff_id_platform_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."platform_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_institution_id_quote_id_quotes_institution_id_id_fk" FOREIGN KEY ("institution_id","quote_id") REFERENCES "public"."quotes"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_institution_id_student_user_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Quotes are tenant tables owned by a campus (a campus orders its own students).
SELECT enable_tenant_rls('quotes');
--> statement-breakpoint
SELECT enable_tenant_rls('quote_lines');
--> statement-breakpoint
SELECT enable_campus_rls('quotes', false);
--> statement-breakpoint
SELECT enable_campus_rls('quote_lines', false);
--> statement-breakpoint
-- The internal portal's own tables: the platform role only. The school-facing runtime role cannot
-- read staff accounts or sessions at all, and may only read how to pay (shown on quotes).
REVOKE ALL ON platform_staff, platform_sessions FROM app_runtime;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON platform_settings FROM app_runtime;
--> statement-breakpoint
GRANT SELECT ON platform_settings TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_staff, platform_sessions, platform_settings TO app_platform;
--> statement-breakpoint
INSERT INTO platform_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
