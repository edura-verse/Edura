CREATE TABLE "literacy_assignees" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	CONSTRAINT "literacy_assignees_assignment_id_student_user_id_pk" PRIMARY KEY("assignment_id","student_user_id")
);
--> statement-breakpoint
CREATE TABLE "literacy_assignments" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"activity" text NOT NULL,
	"level" integer NOT NULL,
	"due_on" date,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "literacy_assignments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "literacy_assignments_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "literacy_assignments_level" CHECK ("literacy_assignments"."level" between 1 and 3),
	CONSTRAINT "literacy_assignments_activity" CHECK (length("literacy_assignments"."activity") between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "literacy_sessions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"assignment_id" uuid,
	"activity" text NOT NULL,
	"level" integer NOT NULL,
	"seed" integer NOT NULL,
	"questions" jsonb NOT NULL,
	"answers" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"score" integer,
	"total" integer NOT NULL,
	CONSTRAINT "literacy_sessions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "literacy_sessions_score" CHECK (("literacy_sessions"."score" is null) = ("literacy_sessions"."completed_at" is null) and ("literacy_sessions"."score" is null or "literacy_sessions"."score" between 0 and "literacy_sessions"."total"))
);
--> statement-breakpoint
ALTER TABLE "literacy_assignees" ADD CONSTRAINT "literacy_assignees_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_assignees" ADD CONSTRAINT "literacy_assignees_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_assignees" ADD CONSTRAINT "literacy_assignees_institution_id_assignment_id_literacy_assignments_institution_id_id_fk" FOREIGN KEY ("institution_id","assignment_id") REFERENCES "public"."literacy_assignments"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_assignees" ADD CONSTRAINT "literacy_assignees_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_assignments" ADD CONSTRAINT "literacy_assignments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_assignments" ADD CONSTRAINT "literacy_assignments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_assignments" ADD CONSTRAINT "literacy_assignments_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_sessions" ADD CONSTRAINT "literacy_sessions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_sessions" ADD CONSTRAINT "literacy_sessions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_sessions" ADD CONSTRAINT "literacy_sessions_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "literacy_sessions" ADD CONSTRAINT "literacy_sessions_institution_id_assignment_id_literacy_assignments_institution_id_id_fk" FOREIGN KEY ("institution_id","assignment_id") REFERENCES "public"."literacy_assignments"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "literacy_sessions_student_idx" ON "literacy_sessions" USING btree ("student_user_id","activity","level");--> statement-breakpoint
CREATE INDEX "literacy_sessions_assignment_idx" ON "literacy_sessions" USING btree ("assignment_id");--> statement-breakpoint
-- Early literacy: assignments, who they are for, and each go at an activity. Campus-owned tenant tables.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['literacy_assignments', 'literacy_assignees', 'literacy_sessions']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['literacy_assignments', 'literacy_assignees', 'literacy_sessions']) AS t;
