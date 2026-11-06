CREATE TABLE "academic_sessions" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_sessions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "academic_sessions_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "academic_sessions_tenant_name_key" UNIQUE("institution_id","name"),
	CONSTRAINT "academic_sessions_dates" CHECK ("academic_sessions"."ends_on" > "academic_sessions"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'event' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"description" text,
	"audience" text[] DEFAULT '{staff,students,guardians}' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_events_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "calendar_events_dates" CHECK ("calendar_events"."ends_on" >= "calendar_events"."starts_on"),
	CONSTRAINT "calendar_events_status" CHECK ("calendar_events"."status" in ('draft', 'published')),
	CONSTRAINT "calendar_events_category" CHECK ("calendar_events"."category" in ('event', 'holiday', 'exam', 'meeting', 'deadline', 'other'))
);
--> statement-breakpoint
CREATE TABLE "class_attendance" (
	"institution_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"status" text NOT NULL,
	"marked_by" uuid NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_attendance_class_id_student_user_id_on_date_pk" PRIMARY KEY("class_id","student_user_id","on_date"),
	CONSTRAINT "class_attendance_status" CHECK ("class_attendance"."status" in ('present', 'absent', 'late', 'leave'))
);
--> statement-breakpoint
CREATE TABLE "class_attendance_days" (
	"institution_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"finalized_by" uuid NOT NULL,
	"finalized_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_attendance_days_class_id_on_date_pk" PRIMARY KEY("class_id","on_date")
);
--> statement-breakpoint
CREATE TABLE "class_enrolments" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"session_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"roll_no" text,
	"status" text DEFAULT 'enrolled' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_enrolments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "class_enrolments_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "class_enrolments_session_student_key" UNIQUE("session_id","student_user_id"),
	CONSTRAINT "class_enrolments_status" CHECK ("class_enrolments"."status" in ('enrolled', 'completed', 'transferred_out'))
);
--> statement-breakpoint
CREATE TABLE "class_subjects" (
	"institution_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"teacher_user_id" uuid,
	CONSTRAINT "class_subjects_class_id_subject_id_pk" PRIMARY KEY("class_id","subject_id")
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"section_id" uuid NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"class_teacher_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classes_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "classes_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "classes_tenant_name_key" UNIQUE("institution_id","name"),
	CONSTRAINT "classes_capacity_positive" CHECK ("classes"."capacity" is null or "classes"."capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "institution_settings" (
	"institution_id" uuid PRIMARY KEY NOT NULL,
	"display_name" text,
	"address" text,
	"phone" text,
	"email" text,
	"timezone" text DEFAULT 'Asia/Karachi' NOT NULL,
	"currency" text DEFAULT 'PKR' NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"brand_color" text,
	"passing_percent" integer DEFAULT 40 NOT NULL,
	"working_days" smallint[] DEFAULT '{1,2,3,4,5,6}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"from_session_id" uuid NOT NULL,
	"from_class_id" uuid NOT NULL,
	"to_session_id" uuid,
	"to_class_id" uuid,
	"action" text NOT NULL,
	"note" text,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "promotions_action" CHECK ("promotions"."action" in ('promoted', 'repeated', 'transferred', 'left'))
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "rooms_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "rooms_tenant_name_key" UNIQUE("institution_id","name")
);
--> statement-breakpoint
CREATE TABLE "sections" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sections_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "sections_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "sections_tenant_name_key" UNIQUE("institution_id","name")
);
--> statement-breakpoint
CREATE TABLE "staff_attendance" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"status" text NOT NULL,
	"check_in" timestamp with time zone,
	"check_out" timestamp with time zone,
	"recorded_by" uuid NOT NULL,
	CONSTRAINT "staff_attendance_user_id_on_date_pk" PRIMARY KEY("user_id","on_date"),
	CONSTRAINT "staff_attendance_status" CHECK ("staff_attendance"."status" in ('present', 'absent', 'late', 'leave')),
	CONSTRAINT "staff_attendance_times" CHECK ("staff_attendance"."check_out" is null or "staff_attendance"."check_in" is null or "staff_attendance"."check_out" >= "staff_attendance"."check_in")
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"category" text,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subjects_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "subjects_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "subjects_tenant_name_key" UNIQUE("institution_id","name")
);
--> statement-breakpoint
CREATE TABLE "terms" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"session_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terms_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "terms_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "terms_session_name_key" UNIQUE("session_id","name"),
	CONSTRAINT "terms_dates" CHECK ("terms"."ends_on" > "terms"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "timetable_entries" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"class_id" uuid NOT NULL,
	"day" smallint NOT NULL,
	"period_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"teacher_user_id" uuid,
	"room_id" uuid,
	CONSTRAINT "timetable_entries_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "timetable_class_slot" UNIQUE("institution_id","class_id","day","period_id"),
	CONSTRAINT "timetable_entries_day" CHECK ("timetable_entries"."day" between 1 and 7)
);
--> statement-breakpoint
CREATE TABLE "timetable_periods" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"period_no" integer NOT NULL,
	"name" text NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"is_break" boolean DEFAULT false NOT NULL,
	CONSTRAINT "timetable_periods_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "timetable_periods_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "timetable_periods_tenant_no_key" UNIQUE("institution_id","period_no"),
	CONSTRAINT "timetable_periods_times" CHECK ("timetable_periods"."ends_at" > "timetable_periods"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance" ADD CONSTRAINT "class_attendance_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance" ADD CONSTRAINT "class_attendance_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance" ADD CONSTRAINT "class_attendance_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance_days" ADD CONSTRAINT "class_attendance_days_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_attendance_days" ADD CONSTRAINT "class_attendance_days_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD CONSTRAINT "class_enrolments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD CONSTRAINT "class_enrolments_institution_id_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD CONSTRAINT "class_enrolments_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD CONSTRAINT "class_enrolments_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_institution_id_teacher_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","teacher_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_institution_id_section_id_sections_institution_id_id_fk" FOREIGN KEY ("institution_id","section_id") REFERENCES "public"."sections"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_institution_id_class_teacher_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","class_teacher_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD CONSTRAINT "institution_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_institution_id_from_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","from_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_institution_id_from_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","from_class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_institution_id_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_period_id_timetable_periods_institution_id_id_fk" FOREIGN KEY ("institution_id","period_id") REFERENCES "public"."timetable_periods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_room_id_rooms_institution_id_id_fk" FOREIGN KEY ("institution_id","room_id") REFERENCES "public"."rooms"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_institution_id_teacher_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","teacher_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_periods" ADD CONSTRAINT "timetable_periods_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "academic_sessions_one_current" ON "academic_sessions" USING btree ("institution_id") WHERE "academic_sessions"."is_current";--> statement-breakpoint
CREATE INDEX "calendar_events_tenant_date_idx" ON "calendar_events" USING btree ("institution_id","starts_on");--> statement-breakpoint
CREATE INDEX "class_attendance_date_idx" ON "class_attendance" USING btree ("institution_id","on_date");--> statement-breakpoint
CREATE INDEX "class_enrolments_class_idx" ON "class_enrolments" USING btree ("class_id","session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "terms_one_current" ON "terms" USING btree ("institution_id") WHERE "terms"."is_current";--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_teacher_slot" ON "timetable_entries" USING btree ("institution_id","teacher_user_id","day","period_id") WHERE "timetable_entries"."teacher_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_room_slot" ON "timetable_entries" USING btree ("institution_id","room_id","day","period_id") WHERE "timetable_entries"."room_id" is not null;--> statement-breakpoint

-- Tenant isolation for every new table.
SELECT enable_tenant_rls('institution_settings');
--> statement-breakpoint
SELECT enable_tenant_rls('academic_sessions');
--> statement-breakpoint
SELECT enable_tenant_rls('terms');
--> statement-breakpoint
SELECT enable_tenant_rls('sections');
--> statement-breakpoint
SELECT enable_tenant_rls('classes');
--> statement-breakpoint
SELECT enable_tenant_rls('subjects');
--> statement-breakpoint
SELECT enable_tenant_rls('class_subjects');
--> statement-breakpoint
SELECT enable_tenant_rls('class_enrolments');
--> statement-breakpoint
SELECT enable_tenant_rls('promotions');
--> statement-breakpoint
SELECT enable_tenant_rls('rooms');
--> statement-breakpoint
SELECT enable_tenant_rls('timetable_periods');
--> statement-breakpoint
SELECT enable_tenant_rls('timetable_entries');
--> statement-breakpoint
SELECT enable_tenant_rls('calendar_events');
--> statement-breakpoint
SELECT enable_tenant_rls('class_attendance');
--> statement-breakpoint
SELECT enable_tenant_rls('class_attendance_days');
--> statement-breakpoint
SELECT enable_tenant_rls('staff_attendance');
--> statement-breakpoint

-- Promotion history is append-only.
REVOKE UPDATE, DELETE ON promotions FROM app_runtime, app_platform;
--> statement-breakpoint

-- Existing institutions: Owner gets every permission added in this release, Teacher its new set.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT i.id, r.id, p
      FROM roles r, unnest(ARRAY['academics:read', 'academics:manage', 'homework:manage', 'library:read',
        'library:manage', 'results:read', 'results:enter', 'results:approve', 'results:publish',
        'results:manage', 'finance:read', 'finance:manage', 'comms:send', 'requisitions:request',
        'requisitions:review', 'incidents:manage', 'settings:read', 'settings:manage',
        'staffattendance:manage']) AS p
      WHERE r.institution_id = i.id AND r.key = 'owner'
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT i.id, r.id, p
      FROM roles r, unnest(ARRAY['academics:read', 'homework:manage', 'library:read', 'results:read',
        'results:enter', 'comms:send', 'requisitions:request']) AS p
      WHERE r.institution_id = i.id AND r.key = 'teacher'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
