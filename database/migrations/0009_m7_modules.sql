CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"features" text[] DEFAULT '{}' NOT NULL,
	"limits" jsonb DEFAULT '{}' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "plans_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"effective_from" date NOT NULL,
	"currency" text DEFAULT 'PKR' NOT NULL,
	"enrollment_fee_minor" integer NOT NULL,
	"monthly_fee_minor" integer NOT NULL,
	"monthly_min_minor" integer NOT NULL,
	"monthly_max_minor" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rules_range" CHECK ("pricing_rules"."monthly_fee_minor" between "pricing_rules"."monthly_min_minor" and "pricing_rules"."monthly_max_minor")
);
--> statement-breakpoint
CREATE TABLE "subscription_events" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event" text NOT NULL,
	"detail" jsonb,
	"actor" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"institution_id" uuid PRIMARY KEY NOT NULL,
	"plan_id" uuid NOT NULL,
	"status" text DEFAULT 'trial' NOT NULL,
	"trial_ends_on" date,
	"renews_on" date,
	"requested_plan_id" uuid,
	"started_on" date DEFAULT current_date NOT NULL,
	CONSTRAINT "subscriptions_status" CHECK ("subscriptions"."status" in ('trial', 'active', 'past_due', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "announcements" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"audience" text[] NOT NULL,
	"class_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "announcements_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "announcements_kind" CHECK ("announcements"."kind" in ('announcement', 'notice', 'class_message', 'event', 'exam', 'fee_reminder', 'attendance_alert', 'homework'))
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"institution_id" uuid NOT NULL,
	"notification_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"provider_ref" text,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_notification_id_channel_pk" PRIMARY KEY("notification_id","channel"),
	CONSTRAINT "notification_deliveries_channel" CHECK ("notification_deliveries"."channel" in ('in_app', 'email', 'sms', 'whatsapp')),
	CONSTRAINT "notification_deliveries_status" CHECK ("notification_deliveries"."status" in ('queued', 'delivered', 'failed', 'not_configured'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"announcement_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "notifications_tenant_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "homework" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"class_id" uuid NOT NULL,
	"subject_id" uuid,
	"title" text NOT NULL,
	"instructions" text,
	"due_on" date NOT NULL,
	"max_marks" numeric(6, 2),
	"attachment_ref" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "homework_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "homework_tenant_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "homework_submissions" (
	"institution_id" uuid NOT NULL,
	"homework_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"answer" text,
	"attachment_ref" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_late" boolean DEFAULT false NOT NULL,
	"marks" numeric(6, 2),
	"feedback" text,
	"graded_by" uuid,
	"graded_at" timestamp with time zone,
	CONSTRAINT "homework_submissions_homework_id_student_user_id_pk" PRIMARY KEY("homework_id","student_user_id"),
	CONSTRAINT "homework_submissions_marks" CHECK ("homework_submissions"."marks" is null or "homework_submissions"."marks" >= 0)
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"subject_user_id" uuid,
	"description" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"involved" text,
	"evidence_ref" text,
	"reporter_user_id" uuid NOT NULL,
	"reviewer_user_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incidents_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "incidents_severity" CHECK ("incidents"."severity" in ('low', 'medium', 'high', 'critical')),
	CONSTRAINT "incidents_status" CHECK ("incidents"."status" in ('open', 'investigating', 'resolved', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "book_loans" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"book_id" uuid NOT NULL,
	"borrower_user_id" uuid NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"returned_on" date,
	"fine_minor" integer DEFAULT 0 NOT NULL,
	"issued_by" uuid NOT NULL,
	CONSTRAINT "book_loans_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "book_loans_dates" CHECK ("book_loans"."due_on" >= "book_loans"."issued_on")
);
--> statement-breakpoint
CREATE TABLE "books" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"isbn" text,
	"title" text NOT NULL,
	"author" text,
	"publisher" text,
	"category" text,
	"copies" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "books_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "books_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "books_tenant_isbn_key" UNIQUE("institution_id","isbn"),
	CONSTRAINT "books_copies" CHECK ("books"."copies" >= 0)
);
--> statement-breakpoint
CREATE TABLE "requisitions" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"description" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"estimated_cost_minor" integer,
	"document_ref" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"requester_user_id" uuid NOT NULL,
	"reviewer_user_id" uuid,
	"rejection_reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requisitions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "requisitions_quantity" CHECK ("requisitions"."quantity" > 0),
	CONSTRAINT "requisitions_cost" CHECK ("requisitions"."estimated_cost_minor" is null or "requisitions"."estimated_cost_minor" >= 0),
	CONSTRAINT "requisitions_status" CHECK ("requisitions"."status" in ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'fulfilled'))
);
--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "library_fine_per_day_minor" integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_requested_plan_id_plans_id_fk" FOREIGN KEY ("requested_plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_institution_id_notification_id_notifications_institution_id_id_fk" FOREIGN KEY ("institution_id","notification_id") REFERENCES "public"."notifications"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_institution_id_recipient_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","recipient_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_institution_id_announcement_id_announcements_institution_id_id_fk" FOREIGN KEY ("institution_id","announcement_id") REFERENCES "public"."announcements"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework" ADD CONSTRAINT "homework_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework" ADD CONSTRAINT "homework_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework" ADD CONSTRAINT "homework_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_institution_id_homework_id_homework_institution_id_id_fk" FOREIGN KEY ("institution_id","homework_id") REFERENCES "public"."homework"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_institution_id_subject_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","subject_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_institution_id_reporter_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","reporter_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_institution_id_reviewer_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","reviewer_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_loans" ADD CONSTRAINT "book_loans_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_loans" ADD CONSTRAINT "book_loans_institution_id_book_id_books_institution_id_id_fk" FOREIGN KEY ("institution_id","book_id") REFERENCES "public"."books"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_loans" ADD CONSTRAINT "book_loans_institution_id_borrower_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","borrower_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_institution_id_requester_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","requester_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_institution_id_reviewer_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","reviewer_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_user_id","created_at");--> statement-breakpoint
CREATE INDEX "homework_class_due_idx" ON "homework" USING btree ("class_id","due_on");--> statement-breakpoint
CREATE INDEX "incidents_tenant_idx" ON "incidents" USING btree ("institution_id","created_at");--> statement-breakpoint
CREATE INDEX "book_loans_borrower_idx" ON "book_loans" USING btree ("borrower_user_id");--> statement-breakpoint
CREATE INDEX "book_loans_open_idx" ON "book_loans" USING btree ("book_id") WHERE "book_loans"."returned_on" is null;--> statement-breakpoint
CREATE INDEX "requisitions_requester_idx" ON "requisitions" USING btree ("requester_user_id");
--> statement-breakpoint

-- Tenant isolation for every new tenant table.
SELECT enable_tenant_rls('homework');
--> statement-breakpoint
SELECT enable_tenant_rls('homework_submissions');
--> statement-breakpoint
SELECT enable_tenant_rls('books');
--> statement-breakpoint
SELECT enable_tenant_rls('book_loans');
--> statement-breakpoint
SELECT enable_tenant_rls('announcements');
--> statement-breakpoint
SELECT enable_tenant_rls('notifications');
--> statement-breakpoint
SELECT enable_tenant_rls('notification_deliveries');
--> statement-breakpoint
SELECT enable_tenant_rls('requisitions');
--> statement-breakpoint
SELECT enable_tenant_rls('incidents');
--> statement-breakpoint
SELECT enable_tenant_rls('subscriptions');
--> statement-breakpoint
SELECT enable_tenant_rls('subscription_events');
--> statement-breakpoint

-- History is append-only.
REVOKE UPDATE, DELETE ON subscription_events FROM app_runtime, app_platform;
--> statement-breakpoint

-- Plans and prices are platform-managed: the app only reads them.
REVOKE INSERT, UPDATE, DELETE ON plans, pricing_rules FROM app_runtime;
--> statement-breakpoint

-- Initial plans and the owner's initial per-student pricing (PKR, in paisa). Changing a price later
-- means inserting a new effective-dated row; nothing in the code holds these numbers.
INSERT INTO plans (key, name, features) VALUES
  ('standard', 'Standard', ARRAY[]::text[]),
  ('pro', 'Pro', ARRAY['online_tests', 'training']);
--> statement-breakpoint
INSERT INTO pricing_rules (effective_from, enrollment_fee_minor, monthly_fee_minor, monthly_min_minor, monthly_max_minor)
  VALUES ('2026-01-01', 2000, 3000, 2500, 3000);
