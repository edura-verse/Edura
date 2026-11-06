CREATE TABLE "assessments" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"total_marks" integer NOT NULL,
	"due_on" date,
	"published" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "assessments_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "assessments_kind_valid" CHECK ("assessments"."kind" in ('assignment', 'quiz', 'test', 'exam')),
	CONSTRAINT "assessments_total_positive" CHECK ("assessments"."total_marks" > 0)
);
--> statement-breakpoint
CREATE TABLE "results" (
	"institution_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"marks" numeric(7, 2),
	"remarks" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "results_assessment_id_student_user_id_pk" PRIMARY KEY("assessment_id","student_user_id"),
	CONSTRAINT "results_marks_nonnegative" CHECK ("results"."marks" is null or "results"."marks" >= 0)
);
--> statement-breakpoint
CREATE TABLE "attendance" (
	"institution_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"status" text NOT NULL,
	"marked_by" uuid NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_course_id_student_user_id_on_date_pk" PRIMARY KEY("course_id","student_user_id","on_date"),
	CONSTRAINT "attendance_status_valid" CHECK ("attendance"."status" in ('present', 'absent', 'late', 'leave'))
);
--> statement-breakpoint
CREATE TABLE "courses" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"teacher_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courses_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "courses_tenant_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "enrollments" (
	"institution_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollments_course_id_student_user_id_pk" PRIMARY KEY("course_id","student_user_id")
);
--> statement-breakpoint
CREATE TABLE "fee_payments" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"received_on" date NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_payments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_payments_amount_positive" CHECK ("fee_payments"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "fee_vouchers" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text DEFAULT 'PKR' NOT NULL,
	"due_on" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_vouchers_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_vouchers_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "fee_vouchers_amount_positive" CHECK ("fee_vouchers"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_institution_id_assessment_id_assessments_institution_id_id_fk" FOREIGN KEY ("institution_id","assessment_id") REFERENCES "public"."assessments"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_course_id_student_user_id_enrollments_course_id_student_user_id_fk" FOREIGN KEY ("course_id","student_user_id") REFERENCES "public"."enrollments"("course_id","student_user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_course_id_student_user_id_enrollments_course_id_student_user_id_fk" FOREIGN KEY ("course_id","student_user_id") REFERENCES "public"."enrollments"("course_id","student_user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_institution_id_teacher_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","teacher_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_institution_id_student_user_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_institution_id_voucher_id_fee_vouchers_institution_id_id_fk" FOREIGN KEY ("institution_id","voucher_id") REFERENCES "public"."fee_vouchers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_institution_id_student_user_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Tenant isolation for every new table.
SELECT enable_tenant_rls('courses');
--> statement-breakpoint
SELECT enable_tenant_rls('enrollments');
--> statement-breakpoint
SELECT enable_tenant_rls('attendance');
--> statement-breakpoint
SELECT enable_tenant_rls('assessments');
--> statement-breakpoint
SELECT enable_tenant_rls('results');
--> statement-breakpoint
SELECT enable_tenant_rls('fee_vouchers');
--> statement-breakpoint
SELECT enable_tenant_rls('fee_payments');
--> statement-breakpoint

-- Payment records are append-only (corrections are new records, never edits).
REVOKE UPDATE, DELETE ON fee_payments FROM app_runtime, app_platform;
--> statement-breakpoint

-- Existing institutions: Owner gets every new permission, Teacher gets its standard set.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT i.id, r.id, p
      FROM roles r, unnest(ARRAY['courses:read', 'courses:manage', 'attendance:read', 'attendance:mark',
        'assessments:read', 'assessments:manage', 'fees:read', 'fees:manage']) AS p
      WHERE r.institution_id = i.id AND r.key = 'owner'
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT i.id, r.id, p
      FROM roles r, unnest(ARRAY['courses:read', 'attendance:read', 'attendance:mark',
        'assessments:read', 'assessments:manage']) AS p
      WHERE r.institution_id = i.id AND r.key = 'teacher'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint

-- Sign-up now also gives new Teacher roles their standard permissions (one more argument), so the
-- old 7-argument function is replaced.
DROP FUNCTION signup_institution(text, text, text, text, text, text, text[]);
--> statement-breakpoint
CREATE FUNCTION signup_institution(
  p_slug text,
  p_legal_name text,
  p_type text,
  p_email text,
  p_display_name text,
  p_password_hash text,
  p_permissions text[],
  p_teacher_permissions text[]
) RETURNS TABLE (o_institution_id uuid, o_user_id uuid, o_membership_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_user uuid;
  v_role uuid;
  v_teacher uuid;
  v_mem uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN
    RAISE EXCEPTION 'email unavailable' USING ERRCODE = 'EDU01';
  END IF;
  IF EXISTS (SELECT 1 FROM institutions WHERE slug = p_slug) THEN
    RAISE EXCEPTION 'school code unavailable' USING ERRCODE = 'EDU02';
  END IF;

  INSERT INTO institutions (slug, legal_name, type, status)
    VALUES (p_slug, p_legal_name, p_type, 'active') RETURNING id INTO v_inst;
  PERFORM set_config('app.tenant_id', v_inst::text, true);

  INSERT INTO users (email, display_name) VALUES (p_email, p_display_name) RETURNING id INTO v_user;
  INSERT INTO credentials (user_id, password_hash) VALUES (v_user, p_password_hash);

  INSERT INTO roles (institution_id, key, name, is_system, requires_mfa)
    VALUES (v_inst, 'owner', 'Owner', true, true) RETURNING id INTO v_role;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_role, unnest(p_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'teacher', 'Teacher', true) RETURNING id INTO v_teacher;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_teacher, unnest(p_teacher_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'student', 'Student', true), (v_inst, 'guardian', 'Guardian', true);

  INSERT INTO memberships (institution_id, user_id) VALUES (v_inst, v_user) RETURNING id INTO v_mem;
  INSERT INTO membership_roles (institution_id, membership_id, role_id) VALUES (v_inst, v_mem, v_role);

  INSERT INTO audit_log (institution_id, actor_user_id, action, entity_type, entity_id)
    VALUES (v_inst, v_user, 'institution.signed_up', 'institution', v_inst::text);
  INSERT INTO platform_audit_log (actor, action, reason, target_institution_id)
    VALUES ('self-signup', 'institution.signed_up', 'public organization sign-up', v_inst);

  PERFORM set_config('app.tenant_id', '', true);
  RETURN QUERY SELECT v_inst, v_user, v_mem;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION signup_institution(text, text, text, text, text, text, text[], text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION signup_institution(text, text, text, text, text, text, text[], text[]) TO app_runtime;
