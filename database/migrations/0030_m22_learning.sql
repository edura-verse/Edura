CREATE TABLE "badges" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"metric" text NOT NULL,
	"threshold" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "badges_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "badges_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "badges_code_key" UNIQUE("campus_id","code"),
	CONSTRAINT "badges_metric" CHECK ("badges"."metric" in ('lessons_completed', 'quizzes_completed', 'perfect_quizzes', 'streak_days', 'points_total', 'revisions_done')),
	CONSTRAINT "badges_threshold" CHECK ("badges"."threshold" >= 1)
);
--> statement-breakpoint
CREATE TABLE "point_events" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"points" integer NOT NULL,
	"course_id" uuid,
	"node_id" uuid,
	"assessment_id" uuid,
	"note" text,
	"awarded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "point_events_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "point_events_once" UNIQUE("student_user_id","kind","ref"),
	CONSTRAINT "point_events_points" CHECK ("point_events"."points" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "review_items" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"ease" numeric(4, 2) DEFAULT '2.5' NOT NULL,
	"interval_days" integer DEFAULT 0 NOT NULL,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"due_on" date NOT NULL,
	"last_reviewed_on" date,
	CONSTRAINT "review_items_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "review_items_once" UNIQUE("student_user_id","question_id"),
	CONSTRAINT "review_items_ease" CHECK ("review_items"."ease" >= 1.3)
);
--> statement-breakpoint
CREATE TABLE "skill_stats" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"course_id" uuid,
	"skill" text NOT NULL,
	"answered" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"correct" numeric(10, 2) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_stats_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "skill_stats_counts" CHECK ("skill_stats"."answered" >= 0 and "skill_stats"."skipped" >= 0 and "skill_stats"."correct" >= 0)
);
--> statement-breakpoint
CREATE TABLE "student_activity" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"events" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "student_activity_student_user_id_day_pk" PRIMARY KEY("student_user_id","day"),
	CONSTRAINT "student_activity_events" CHECK ("student_activity"."events" >= 0)
);
--> statement-breakpoint
CREATE TABLE "student_badges" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"badge_id" uuid NOT NULL,
	"awarded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_badges_student_user_id_badge_id_pk" PRIMARY KEY("student_user_id","badge_id")
);
--> statement-breakpoint
ALTER TABLE "content_nodes" ADD COLUMN "skill" text;--> statement-breakpoint
ALTER TABLE "badges" ADD CONSTRAINT "badges_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "badges" ADD CONSTRAINT "badges_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_events" ADD CONSTRAINT "point_events_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_events" ADD CONSTRAINT "point_events_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_events" ADD CONSTRAINT "point_events_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_institution_id_question_id_quiz_questions_institution_id_id_fk" FOREIGN KEY ("institution_id","question_id") REFERENCES "public"."quiz_questions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_stats" ADD CONSTRAINT "skill_stats_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_stats" ADD CONSTRAINT "skill_stats_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_stats" ADD CONSTRAINT "skill_stats_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity" ADD CONSTRAINT "student_activity_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity" ADD CONSTRAINT "student_activity_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity" ADD CONSTRAINT "student_activity_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_badges" ADD CONSTRAINT "student_badges_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_badges" ADD CONSTRAINT "student_badges_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_badges" ADD CONSTRAINT "student_badges_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_badges" ADD CONSTRAINT "student_badges_institution_id_badge_id_badges_institution_id_id_fk" FOREIGN KEY ("institution_id","badge_id") REFERENCES "public"."badges"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "point_events_student_idx" ON "point_events" USING btree ("student_user_id","created_at");--> statement-breakpoint
CREATE INDEX "point_events_course_idx" ON "point_events" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "point_events_assessment_idx" ON "point_events" USING btree ("assessment_id");--> statement-breakpoint
CREATE INDEX "review_items_due_idx" ON "review_items" USING btree ("student_user_id","due_on");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_stats_key" ON "skill_stats" USING btree ("student_user_id",coalesce("course_id", '00000000-0000-0000-0000-000000000000'::uuid),"skill");--> statement-breakpoint
-- Points, streaks, badges, skill records and revision schedules: tenant tables owned by a campus.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['point_events', 'student_activity', 'badges',
  'student_badges', 'skill_stats', 'review_items']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['point_events', 'student_activity', 'badges',
  'student_badges', 'skill_stats', 'review_items']) AS t;
