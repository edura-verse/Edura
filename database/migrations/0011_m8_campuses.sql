CREATE TABLE "campuses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"institution_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"address" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campuses_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "campuses_tenant_code_key" UNIQUE("institution_id","code"),
	CONSTRAINT "campuses_status_valid" CHECK ("campuses"."status" in ('active', 'archived')),
	CONSTRAINT "campuses_code_format" CHECK ("campuses"."code" ~ '^[a-z0-9][a-z0-9-]{0,30}$')
);
--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "class_attendance" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "class_attendance_days" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "classes" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "promotions" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "sections" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "subjects" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "terms" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "timetable_periods" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "assessments" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "enrollments" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "homework" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "homework_submissions" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "active_campus_id" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "book_loans" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "requisitions" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "aptitude_ratings" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "aptitude_skills" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "comment_bank" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "exam_marks" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "grade_bands" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "teacher_remarks" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "campus_id" uuid;--> statement-breakpoint
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance" ADD CONSTRAINT "class_attendance_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance_days" ADD CONSTRAINT "class_attendance_days_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD CONSTRAINT "class_enrolments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_periods" ADD CONSTRAINT "timetable_periods_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework" ADD CONSTRAINT "homework_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_loans" ADD CONSTRAINT "book_loans_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_ratings" ADD CONSTRAINT "aptitude_ratings_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aptitude_skills" ADD CONSTRAINT "aptitude_skills_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_bank" ADD CONSTRAINT "comment_bank_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_bands" ADD CONSTRAINT "grade_bands_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_remarks" ADD CONSTRAINT "teacher_remarks_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Every existing organization gets "Main campus"; all its campus-owned rows move into it; existing
-- non-owner staff role assignments become scoped to it (owners stay org-wide; students/guardians unscoped).
DO $do$
DECLARE
  i record;
  v_campus uuid;
  t text;
  owned text[] := ARRAY['aptitude_ratings', 'assessments', 'attendance', 'book_loans', 'books',
    'class_attendance', 'class_attendance_days', 'class_enrolments', 'class_subjects', 'classes',
    'courses', 'enrollments', 'exam_marks', 'exam_papers', 'exams', 'fee_adjustments',
    'fee_payments', 'fee_vouchers', 'homework', 'homework_submissions', 'incidents',
    'notification_deliveries', 'notifications', 'promotions', 'requisitions', 'results', 'rooms',
    'sections', 'staff_attendance', 'students', 'teacher_remarks', 'timetable_entries'];
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO campuses (institution_id, name, code) VALUES (i.id, 'Main campus', 'main')
      RETURNING id INTO v_campus;
    FOREACH t IN ARRAY owned LOOP
      EXECUTE format('UPDATE %I SET campus_id = $1 WHERE institution_id = $2', t) USING v_campus, i.id;
    END LOOP;
    UPDATE membership_roles mr SET campus_id = v_campus
      FROM roles r
      WHERE r.id = mr.role_id AND r.institution_id = mr.institution_id AND mr.institution_id = i.id
        AND r.key NOT IN ('owner', 'student', 'guardian');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
DO $do$
DECLARE
  t text;
  owned text[] := ARRAY['aptitude_ratings', 'assessments', 'attendance', 'book_loans', 'books',
    'class_attendance', 'class_attendance_days', 'class_enrolments', 'class_subjects', 'classes',
    'courses', 'enrollments', 'exam_marks', 'exam_papers', 'exams', 'fee_adjustments',
    'fee_payments', 'fee_vouchers', 'homework', 'homework_submissions', 'incidents',
    'notification_deliveries', 'notifications', 'promotions', 'requisitions', 'results', 'rooms',
    'sections', 'staff_attendance', 'students', 'teacher_remarks', 'timetable_entries'];
  defaults text[] := ARRAY['academic_sessions', 'announcements', 'aptitude_skills',
    'calendar_events', 'comment_bank', 'fee_structures', 'grade_bands', 'ledger_entries', 'roles',
    'subjects', 'terms', 'timetable_periods'];
BEGIN
  FOREACH t IN ARRAY owned || defaults LOOP
    EXECUTE format($q$ALTER TABLE %I ALTER COLUMN campus_id SET DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid$q$, t);
  END LOOP;
  FOREACH t IN ARRAY owned LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN campus_id SET NOT NULL', t);
  END LOOP;
END
$do$;
--> statement-breakpoint
SELECT enable_tenant_rls('campuses');
--> statement-breakpoint
-- Sign-up also creates the organization's first campus (same 8-argument function as 0005, plus one insert).
CREATE OR REPLACE FUNCTION signup_institution(
  p_slug text, p_legal_name text, p_type text, p_email text, p_display_name text,
  p_password_hash text, p_permissions text[], p_teacher_permissions text[]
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
  PERFORM set_config('app.campus_id', '', true);
  INSERT INTO campuses (institution_id, name, code) VALUES (v_inst, 'Main campus', 'main');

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
