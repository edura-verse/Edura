CREATE TABLE "question_bank" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"subject_id" uuid,
	"type" text NOT NULL,
	"prompt" text NOT NULL,
	"body" jsonb NOT NULL,
	"points" integer DEFAULT 1 NOT NULL,
	"explanation" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_bank_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "question_bank_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "question_bank_points" CHECK ("question_bank"."points" between 1 and 100),
	CONSTRAINT "question_bank_type" CHECK (length("question_bank"."type") between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "quiz_answers" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"answer" jsonb NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"points" numeric(6, 2),
	"auto_marked" boolean DEFAULT false NOT NULL,
	"feedback" text,
	"marked_by" uuid,
	"marked_at" timestamp with time zone,
	CONSTRAINT "quiz_answers_attempt_id_question_id_pk" PRIMARY KEY("attempt_id","question_id"),
	CONSTRAINT "quiz_answers_points" CHECK ("quiz_answers"."points" is null or "quiz_answers"."points" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quiz_assignees" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"quiz_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	CONSTRAINT "quiz_assignees_quiz_id_student_user_id_pk" PRIMARY KEY("quiz_id","student_user_id")
);
--> statement-breakpoint
CREATE TABLE "quiz_attempts" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"seed" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"submit_reason" text,
	"score" numeric(7, 2),
	"pending_manual" integer DEFAULT 0 NOT NULL,
	"feedback" text,
	"graded_by" uuid,
	"graded_at" timestamp with time zone,
	CONSTRAINT "quiz_attempts_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "quiz_attempts_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "quiz_attempts_no_key" UNIQUE("quiz_id","student_user_id","attempt_no"),
	CONSTRAINT "quiz_attempts_status" CHECK ("quiz_attempts"."status" in ('in_progress', 'submitted', 'graded')),
	CONSTRAINT "quiz_attempts_reason" CHECK ("quiz_attempts"."submit_reason" is null or "quiz_attempts"."submit_reason" in ('student', 'timeout')),
	CONSTRAINT "quiz_attempts_no" CHECK ("quiz_attempts"."attempt_no" >= 1),
	CONSTRAINT "quiz_attempts_score" CHECK ("quiz_attempts"."score" is null or "quiz_attempts"."score" >= 0),
	CONSTRAINT "quiz_attempts_pending" CHECK ("quiz_attempts"."pending_manual" >= 0),
	CONSTRAINT "quiz_attempts_submitted" CHECK (("quiz_attempts"."status" = 'in_progress') = ("quiz_attempts"."submitted_at" is null))
);
--> statement-breakpoint
CREATE TABLE "quiz_questions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"parent_id" uuid,
	"position" integer NOT NULL,
	"type" text NOT NULL,
	"prompt" text NOT NULL,
	"body" jsonb NOT NULL,
	"points" integer NOT NULL,
	"explanation" text,
	"source_bank_id" uuid,
	CONSTRAINT "quiz_questions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "quiz_questions_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "quiz_questions_position_key" UNIQUE("quiz_id","position"),
	CONSTRAINT "quiz_questions_points" CHECK ("quiz_questions"."points" between 0 and 100),
	CONSTRAINT "quiz_questions_position" CHECK ("quiz_questions"."position" >= 0),
	CONSTRAINT "quiz_questions_parent" CHECK ("quiz_questions"."parent_id" is null or "quiz_questions"."parent_id" <> "quiz_questions"."id"),
	CONSTRAINT "quiz_questions_type" CHECK (length("quiz_questions"."type") between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "quizzes" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"instructions" text,
	"opens_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"duration_minutes" integer,
	"max_attempts" integer DEFAULT 1 NOT NULL,
	"shuffle_questions" boolean DEFAULT false NOT NULL,
	"shuffle_options" boolean DEFAULT false NOT NULL,
	"scoring" text DEFAULT 'highest' NOT NULL,
	"show_answers" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quizzes_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "quizzes_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "quizzes_assessment_key" UNIQUE("institution_id","assessment_id"),
	CONSTRAINT "quizzes_status" CHECK ("quizzes"."status" in ('draft', 'live', 'closed')),
	CONSTRAINT "quizzes_scoring" CHECK ("quizzes"."scoring" in ('highest', 'latest', 'first')),
	CONSTRAINT "quizzes_duration" CHECK ("quizzes"."duration_minutes" is null or "quizzes"."duration_minutes" between 1 and 600),
	CONSTRAINT "quizzes_attempts" CHECK ("quizzes"."max_attempts" between 1 and 20),
	CONSTRAINT "quizzes_window" CHECK ("quizzes"."opens_at" is null or "quizzes"."closes_at" is null or "quizzes"."closes_at" > "quizzes"."opens_at")
);
--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_institution_id_owner_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","owner_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_institution_id_attempt_id_quiz_attempts_institution_id_id_fk" FOREIGN KEY ("institution_id","attempt_id") REFERENCES "public"."quiz_attempts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_institution_id_question_id_quiz_questions_institution_id_id_fk" FOREIGN KEY ("institution_id","question_id") REFERENCES "public"."quiz_questions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_assignees" ADD CONSTRAINT "quiz_assignees_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_assignees" ADD CONSTRAINT "quiz_assignees_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_assignees" ADD CONSTRAINT "quiz_assignees_institution_id_quiz_id_quizzes_institution_id_id_fk" FOREIGN KEY ("institution_id","quiz_id") REFERENCES "public"."quizzes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_assignees" ADD CONSTRAINT "quiz_assignees_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_institution_id_quiz_id_quizzes_institution_id_id_fk" FOREIGN KEY ("institution_id","quiz_id") REFERENCES "public"."quizzes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_institution_id_quiz_id_quizzes_institution_id_id_fk" FOREIGN KEY ("institution_id","quiz_id") REFERENCES "public"."quizzes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_institution_id_parent_id_quiz_questions_institution_id_id_fk" FOREIGN KEY ("institution_id","parent_id") REFERENCES "public"."quiz_questions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_institution_id_assessment_id_assessments_institution_id_id_fk" FOREIGN KEY ("institution_id","assessment_id") REFERENCES "public"."assessments"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "question_bank_subject_idx" ON "question_bank" USING btree ("subject_id","type");--> statement-breakpoint
CREATE INDEX "quiz_answers_question_idx" ON "quiz_answers" USING btree ("question_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quiz_attempts_one_open" ON "quiz_attempts" USING btree ("quiz_id","student_user_id") WHERE "quiz_attempts"."status" = 'in_progress';--> statement-breakpoint
CREATE INDEX "quiz_attempts_quiz_idx" ON "quiz_attempts" USING btree ("quiz_id","status");--> statement-breakpoint
CREATE INDEX "quiz_attempts_student_idx" ON "quiz_attempts" USING btree ("student_user_id","quiz_id");--> statement-breakpoint
-- Online quizzes. Every table is a tenant table owned by a campus: a quiz, its questions, a
-- student's attempts and answers, and the question bank all stay inside the campus that made them.
SELECT enable_tenant_rls('quizzes');
--> statement-breakpoint
SELECT enable_tenant_rls('quiz_questions');
--> statement-breakpoint
SELECT enable_tenant_rls('quiz_assignees');
--> statement-breakpoint
SELECT enable_tenant_rls('quiz_attempts');
--> statement-breakpoint
SELECT enable_tenant_rls('quiz_answers');
--> statement-breakpoint
SELECT enable_tenant_rls('question_bank');
--> statement-breakpoint
SELECT enable_campus_rls('quizzes', false);
--> statement-breakpoint
SELECT enable_campus_rls('quiz_questions', false);
--> statement-breakpoint
SELECT enable_campus_rls('quiz_assignees', false);
--> statement-breakpoint
SELECT enable_campus_rls('quiz_attempts', false);
--> statement-breakpoint
SELECT enable_campus_rls('quiz_answers', false);
--> statement-breakpoint
SELECT enable_campus_rls('question_bank', false);
