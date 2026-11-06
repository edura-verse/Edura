CREATE TABLE "fee_adjustments" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"reason" text NOT NULL,
	"authorized_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_adjustments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_adjustments_nonzero" CHECK ("fee_adjustments"."amount_minor" <> 0),
	CONSTRAINT "fee_adjustments_reason" CHECK (length(trim("fee_adjustments"."reason")) > 0),
	CONSTRAINT "fee_adjustments_kind" CHECK ("fee_adjustments"."kind" in ('scholarship', 'discount', 'sibling_discount', 'concession', 'waiver', 'late_fee', 'custom'))
);
--> statement-breakpoint
CREATE TABLE "fee_structures" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"class_id" uuid,
	"student_user_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_structures_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_structures_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "fee_structures_amount_positive" CHECK ("fee_structures"."amount_minor" > 0),
	CONSTRAINT "fee_structures_kind" CHECK ("fee_structures"."kind" in ('monthly', 'annual', 'admission', 'registration', 'exam', 'transport', 'other')),
	CONSTRAINT "fee_structures_one_target" CHECK ("fee_structures"."class_id" is null or "fee_structures"."student_user_id" is null)
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"on_date" date NOT NULL,
	"reference" text,
	"note" text,
	"attachment_ref" text,
	"recorded_by" uuid NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "ledger_amount_positive" CHECK ("ledger_entries"."amount_minor" > 0),
	CONSTRAINT "ledger_kind" CHECK ("ledger_entries"."kind" in ('income', 'expense'))
);
--> statement-breakpoint
CREATE TABLE "aptitude_ratings" (
	"institution_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"comment" text,
	"rated_by" uuid NOT NULL,
	CONSTRAINT "aptitude_ratings_skill_id_student_user_id_term_id_pk" PRIMARY KEY("skill_id","student_user_id","term_id"),
	CONSTRAINT "aptitude_ratings_min" CHECK ("aptitude_ratings"."rating" >= 1)
);
--> statement-breakpoint
CREATE TABLE "aptitude_skills" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"max_rating" integer DEFAULT 5 NOT NULL,
	CONSTRAINT "aptitude_skills_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "aptitude_skills_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "aptitude_skills_name_key" UNIQUE("institution_id","name"),
	CONSTRAINT "aptitude_skills_scale" CHECK ("aptitude_skills"."max_rating" between 2 and 10)
);
--> statement-breakpoint
CREATE TABLE "comment_bank" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"category" text NOT NULL,
	"text" text NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "comment_bank_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "comment_bank_category" CHECK ("comment_bank"."category" in ('positive', 'improvement', 'academic', 'behavior', 'custom'))
);
--> statement-breakpoint
CREATE TABLE "exam_marks" (
	"institution_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"marks" numeric(6, 2),
	"absent" boolean DEFAULT false NOT NULL,
	"entered_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_marks_exam_id_subject_id_student_user_id_pk" PRIMARY KEY("exam_id","subject_id","student_user_id"),
	CONSTRAINT "exam_marks_nonneg" CHECK ("exam_marks"."marks" is null or "exam_marks"."marks" >= 0)
);
--> statement-breakpoint
CREATE TABLE "exam_papers" (
	"institution_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"max_marks" integer NOT NULL,
	"pass_marks" integer NOT NULL,
	"exam_date" date,
	CONSTRAINT "exam_papers_exam_id_subject_id_pk" PRIMARY KEY("exam_id","subject_id"),
	CONSTRAINT "exam_papers_max" CHECK ("exam_papers"."max_marks" > 0),
	CONSTRAINT "exam_papers_pass" CHECK ("exam_papers"."pass_marks" >= 0 and "exam_papers"."pass_marks" <= "exam_papers"."max_marks")
);
--> statement-breakpoint
CREATE TABLE "exams" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"session_id" uuid NOT NULL,
	"term_id" uuid,
	"class_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid NOT NULL,
	"approved_by" uuid,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exams_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "exams_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "exams_class_name_session_key" UNIQUE("class_id","session_id","name"),
	CONSTRAINT "exams_type" CHECK ("exams"."type" in ('monthly', 'midterm', 'final', 'annual', 'custom')),
	CONSTRAINT "exams_status" CHECK ("exams"."status" in ('draft', 'under_review', 'approved', 'published'))
);
--> statement-breakpoint
CREATE TABLE "grade_bands" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"min_percent" integer NOT NULL,
	"grade" text NOT NULL,
	"remark" text,
	CONSTRAINT "grade_bands_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "grade_bands_min_key" UNIQUE("institution_id","min_percent"),
	CONSTRAINT "grade_bands_grade_key" UNIQUE("institution_id","grade"),
	CONSTRAINT "grade_bands_range" CHECK ("grade_bands"."min_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "teacher_remarks" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"term_id" uuid,
	"category" text NOT NULL,
	"remark" text NOT NULL,
	"author_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_remarks_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "teacher_remarks_category" CHECK ("teacher_remarks"."category" in ('academic', 'behavior', 'discipline', 'participation', 'attendance', 'improvement', 'general'))
);
--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "structure_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "period" text;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_institution_id_voucher_id_fee_vouchers_institution_id_id_fk" FOREIGN KEY ("institution_id","voucher_id") REFERENCES "public"."fee_vouchers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_institution_id_authorized_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","authorized_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_ratings" ADD CONSTRAINT "aptitude_ratings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_ratings" ADD CONSTRAINT "aptitude_ratings_institution_id_skill_id_aptitude_skills_institution_id_id_fk" FOREIGN KEY ("institution_id","skill_id") REFERENCES "public"."aptitude_skills"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_ratings" ADD CONSTRAINT "aptitude_ratings_institution_id_term_id_terms_institution_id_id_fk" FOREIGN KEY ("institution_id","term_id") REFERENCES "public"."terms"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_ratings" ADD CONSTRAINT "aptitude_ratings_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_skills" ADD CONSTRAINT "aptitude_skills_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_bank" ADD CONSTRAINT "comment_bank_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_exam_id_exams_institution_id_id_fk" FOREIGN KEY ("institution_id","exam_id") REFERENCES "public"."exams"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_institution_id_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_institution_id_term_id_terms_institution_id_id_fk" FOREIGN KEY ("institution_id","term_id") REFERENCES "public"."terms"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_bands" ADD CONSTRAINT "grade_bands_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_remarks" ADD CONSTRAINT "teacher_remarks_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_remarks" ADD CONSTRAINT "teacher_remarks_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_remarks" ADD CONSTRAINT "teacher_remarks_institution_id_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_remarks" ADD CONSTRAINT "teacher_remarks_institution_id_term_id_terms_institution_id_id_fk" FOREIGN KEY ("institution_id","term_id") REFERENCES "public"."terms"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fee_adjustments_voucher_idx" ON "fee_adjustments" USING btree ("voucher_id");--> statement-breakpoint
CREATE INDEX "ledger_tenant_date_idx" ON "ledger_entries" USING btree ("institution_id","on_date");--> statement-breakpoint
CREATE INDEX "exam_marks_student_idx" ON "exam_marks" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "teacher_remarks_student_idx" ON "teacher_remarks" USING btree ("student_user_id","session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_vouchers_structure_period" ON "fee_vouchers" USING btree ("institution_id","structure_id","student_user_id","period") WHERE "fee_vouchers"."structure_id" is not null;
--> statement-breakpoint

-- Tenant isolation for every new table.
SELECT enable_tenant_rls('fee_structures');
--> statement-breakpoint
SELECT enable_tenant_rls('fee_adjustments');
--> statement-breakpoint
SELECT enable_tenant_rls('ledger_entries');
--> statement-breakpoint
SELECT enable_tenant_rls('exams');
--> statement-breakpoint
SELECT enable_tenant_rls('exam_papers');
--> statement-breakpoint
SELECT enable_tenant_rls('exam_marks');
--> statement-breakpoint
SELECT enable_tenant_rls('grade_bands');
--> statement-breakpoint
SELECT enable_tenant_rls('teacher_remarks');
--> statement-breakpoint
SELECT enable_tenant_rls('comment_bank');
--> statement-breakpoint
SELECT enable_tenant_rls('aptitude_skills');
--> statement-breakpoint
SELECT enable_tenant_rls('aptitude_ratings');
--> statement-breakpoint

-- Money records are append-only: corrections are new rows (adjustments) or voids, never edits.
REVOKE UPDATE, DELETE ON fee_adjustments FROM app_runtime, app_platform;
--> statement-breakpoint
REVOKE DELETE ON ledger_entries FROM app_runtime, app_platform;
--> statement-breakpoint

-- One definition of what a voucher is worth: price plus adjustments, minus payments. The view runs
-- with the caller's rights, so tenant isolation (RLS) applies to it too.
CREATE VIEW fee_voucher_balances WITH (security_invoker = true) AS
SELECT v.institution_id, v.id, v.student_user_id, v.title, v.due_on, v.created_at,
  v.amount_minor AS gross_minor,
  coalesce(a.total, 0)::int AS adjustments_minor,
  (v.amount_minor + coalesce(a.total, 0))::int AS net_minor,
  coalesce(p.paid, 0)::int AS paid_minor,
  (v.amount_minor + coalesce(a.total, 0) - coalesce(p.paid, 0))::int AS balance_minor
FROM fee_vouchers v
LEFT JOIN (SELECT voucher_id, sum(amount_minor) AS total FROM fee_adjustments GROUP BY voucher_id) a ON a.voucher_id = v.id
LEFT JOIN (SELECT voucher_id, sum(amount_minor) AS paid FROM fee_payments GROUP BY voucher_id) p ON p.voucher_id = v.id;
