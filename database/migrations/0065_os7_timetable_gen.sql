CREATE TABLE "fixed_lessons" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"class_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"day" smallint NOT NULL,
	"period_id" uuid NOT NULL,
	"teacher_user_id" uuid,
	"room_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_lessons_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fixed_lessons_slot" UNIQUE("institution_id","class_id","day","period_id"),
	CONSTRAINT "fixed_lessons_day" CHECK ("fixed_lessons"."day" between 1 and 7)
);
--> statement-breakpoint
CREATE TABLE "teacher_availability" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"day" smallint NOT NULL,
	"period_id" uuid NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "teacher_availability_staff_user_id_day_period_id_pk" PRIMARY KEY("staff_user_id","day","period_id"),
	CONSTRAINT "teacher_availability_day" CHECK ("teacher_availability"."day" between 1 and 7),
	CONSTRAINT "teacher_availability_kind" CHECK ("teacher_availability"."kind" in ('unavailable', 'preferred'))
);
--> statement-breakpoint
CREATE TABLE "teacher_load_limits" (
	"institution_id" uuid NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"max_per_day" smallint,
	"max_per_week" smallint,
	"max_consecutive" smallint,
	CONSTRAINT "teacher_load_limits_institution_id_staff_user_id_pk" PRIMARY KEY("institution_id","staff_user_id"),
	CONSTRAINT "teacher_load_limits_day" CHECK ("teacher_load_limits"."max_per_day" is null or "teacher_load_limits"."max_per_day" between 1 and 12),
	CONSTRAINT "teacher_load_limits_week" CHECK ("teacher_load_limits"."max_per_week" is null or "teacher_load_limits"."max_per_week" between 1 and 80),
	CONSTRAINT "teacher_load_limits_consecutive" CHECK ("teacher_load_limits"."max_consecutive" is null or "teacher_load_limits"."max_consecutive" between 1 and 12)
);
--> statement-breakpoint
CREATE TABLE "timetable_version_entries" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"version_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"day" smallint NOT NULL,
	"period_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"teacher_user_id" uuid,
	"room_id" uuid,
	"fixed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "timetable_version_entries_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "timetable_version_class_slot" UNIQUE("version_id","class_id","day","period_id"),
	CONSTRAINT "timetable_version_entries_day" CHECK ("timetable_version_entries"."day" between 1 and 7)
);
--> statement-breakpoint
CREATE TABLE "timetable_versions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source" text DEFAULT 'generated' NOT NULL,
	"generation_status" text DEFAULT 'none' NOT NULL,
	"progress" smallint DEFAULT 0 NOT NULL,
	"stage" text,
	"error" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"outcome" text,
	"quality" smallint,
	"breakdown" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"unplaced" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stats" jsonb,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"approval_request_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"locked_at" timestamp with time zone,
	CONSTRAINT "timetable_versions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "timetable_versions_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "timetable_versions_status" CHECK ("timetable_versions"."status" in ('draft', 'submitted', 'published', 'archived')),
	CONSTRAINT "timetable_versions_source" CHECK ("timetable_versions"."source" in ('generated', 'manual', 'live_copy')),
	CONSTRAINT "timetable_versions_generation" CHECK ("timetable_versions"."generation_status" in ('none', 'queued', 'running', 'done', 'failed')),
	CONSTRAINT "timetable_versions_progress" CHECK ("timetable_versions"."progress" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "class_subjects" ADD COLUMN "periods_per_week" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD COLUMN "needs_room_type" text;--> statement-breakpoint
ALTER TABLE "class_subjects" ADD COLUMN "allow_double" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "room_type" text DEFAULT 'classroom' NOT NULL;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_period_id_timetable_periods_institution_id_id_fk" FOREIGN KEY ("institution_id","period_id") REFERENCES "public"."timetable_periods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_room_id_rooms_institution_id_id_fk" FOREIGN KEY ("institution_id","room_id") REFERENCES "public"."rooms"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_lessons" ADD CONSTRAINT "fixed_lessons_institution_id_teacher_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","teacher_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_institution_id_staff_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","staff_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_institution_id_period_id_timetable_periods_institution_id_id_fk" FOREIGN KEY ("institution_id","period_id") REFERENCES "public"."timetable_periods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_load_limits" ADD CONSTRAINT "teacher_load_limits_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_load_limits" ADD CONSTRAINT "teacher_load_limits_institution_id_staff_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","staff_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_version_id_timetable_versions_institution_id_id_fk" FOREIGN KEY ("institution_id","version_id") REFERENCES "public"."timetable_versions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_period_id_timetable_periods_institution_id_id_fk" FOREIGN KEY ("institution_id","period_id") REFERENCES "public"."timetable_periods"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_room_id_rooms_institution_id_id_fk" FOREIGN KEY ("institution_id","room_id") REFERENCES "public"."rooms"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_version_entries" ADD CONSTRAINT "timetable_version_entries_institution_id_teacher_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","teacher_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_versions" ADD CONSTRAINT "timetable_versions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_versions" ADD CONSTRAINT "timetable_versions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_versions" ADD CONSTRAINT "timetable_versions_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_version_teacher_slot" ON "timetable_version_entries" USING btree ("version_id","teacher_user_id","day","period_id") WHERE "timetable_version_entries"."teacher_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_version_room_slot" ON "timetable_version_entries" USING btree ("version_id","room_id","day","period_id") WHERE "timetable_version_entries"."room_id" is not null;--> statement-breakpoint
CREATE INDEX "timetable_version_entries_version_idx" ON "timetable_version_entries" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_versions_one_published" ON "timetable_versions" USING btree ("institution_id","campus_id") WHERE "timetable_versions"."status" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_versions_one_running" ON "timetable_versions" USING btree ("institution_id","campus_id") WHERE "timetable_versions"."generation_status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "timetable_versions_campus_idx" ON "timetable_versions" USING btree ("institution_id","campus_id","created_at");--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_periods" CHECK ("class_subjects"."periods_per_week" between 0 and 60);--> statement-breakpoint
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_room_type" CHECK ("class_subjects"."needs_room_type" is null or "class_subjects"."needs_room_type" in ('classroom', 'lab', 'computer', 'hall'));--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_room_type" CHECK ("rooms"."room_type" in ('classroom', 'lab', 'computer', 'hall'));
--> statement-breakpoint
-- os-s7 (timetable generator): tenant + campus isolation for every new table. Teacher load limits belong to the
-- person, not a campus, so they get tenant isolation only.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['teacher_availability', 'teacher_load_limits',
  'fixed_lessons', 'timetable_versions', 'timetable_version_entries']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['teacher_availability', 'fixed_lessons',
  'timetable_versions', 'timetable_version_entries']) AS t;
--> statement-breakpoint
-- Plan feature (decision D1): the generator is Standard and up. The manual editor stays on every plan.
UPDATE plans SET features = array_append(features, 'timetable_generator')
  WHERE key IN ('standard', 'enterprise') AND NOT 'timetable_generator' = ANY(features);
--> statement-breakpoint
-- A published (locked) version and its lessons never change; the one allowed edit is published -> archived.
CREATE FUNCTION timetable_versions_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'a published timetable version cannot be deleted' USING ERRCODE = '55000', CONSTRAINT = 'timetable_versions_locked';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.locked_at IS NOT NULL THEN
    IF NEW.status = 'archived' AND OLD.status = 'published'
       AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a published timetable version cannot be changed' USING ERRCODE = '55000', CONSTRAINT = 'timetable_versions_locked';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER timetable_versions_guard BEFORE UPDATE OR DELETE ON timetable_versions
  FOR EACH ROW EXECUTE FUNCTION timetable_versions_guard();
--> statement-breakpoint
-- Lessons of a version can only change while it is a draft.
CREATE FUNCTION timetable_version_entries_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM timetable_versions
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.version_id ELSE NEW.version_id END;
  IF v_status IS NOT NULL AND v_status <> 'draft' THEN
    RAISE EXCEPTION 'only a draft timetable version can be edited' USING ERRCODE = '55000', CONSTRAINT = 'timetable_versions_locked';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER timetable_version_entries_guard BEFORE INSERT OR UPDATE OR DELETE ON timetable_version_entries
  FOR EACH ROW EXECUTE FUNCTION timetable_version_entries_guard();
--> statement-breakpoint
-- Bug fix: a teacher cannot teach two classes at the same CLOCK time, even when the lessons belong to campuses
-- whose period plans differ (the old index compared period ids, which are per campus). SECURITY DEFINER so a
-- campus-scoped session still sees the lessons of the teacher's other campuses (only the tenant policy applies
-- to the owner). Existing rows are not touched; only new or moved lessons are checked.
CREATE FUNCTION timetable_teacher_clock_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  p_from time;
  p_to time;
BEGIN
  IF NEW.teacher_user_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.teacher_user_id IS NOT DISTINCT FROM OLD.teacher_user_id
     AND NEW.day = OLD.day AND NEW.period_id = OLD.period_id THEN
    RETURN NEW;
  END IF;
  SELECT starts_at, ends_at INTO p_from, p_to FROM timetable_periods WHERE id = NEW.period_id;
  IF p_from IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('timetable-teacher:' || NEW.teacher_user_id::text || ':' || NEW.day::text, 0));
  IF EXISTS (
    SELECT 1 FROM timetable_entries e JOIN timetable_periods q ON q.id = e.period_id
    WHERE e.institution_id = NEW.institution_id AND e.teacher_user_id = NEW.teacher_user_id
      AND e.day = NEW.day AND e.id <> NEW.id AND q.starts_at < p_to AND q.ends_at > p_from
  ) THEN
    RAISE EXCEPTION 'the teacher already teaches at that time' USING ERRCODE = '23P01', CONSTRAINT = 'timetable_teacher_clock';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION timetable_teacher_clock_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER timetable_teacher_clock_guard BEFORE INSERT OR UPDATE ON timetable_entries
  FOR EACH ROW EXECUTE FUNCTION timetable_teacher_clock_guard();
--> statement-breakpoint
-- What each teacher is teaching in LIVE timetables of any campus, as clock intervals, except the lessons of the
-- given classes (the ones being generated). Intervals only: no class, subject or room leaks across campuses.
CREATE FUNCTION timetable_busy_outside(p_class_ids uuid[])
  RETURNS TABLE (teacher_user_id uuid, day smallint, starts_at time, ends_at time)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT e.teacher_user_id, e.day, p.starts_at, p.ends_at
  FROM timetable_entries e JOIN timetable_periods p ON p.id = e.period_id
  WHERE e.teacher_user_id IS NOT NULL AND e.institution_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND NOT (e.class_id = ANY (p_class_ids))
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION timetable_busy_outside(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION timetable_busy_outside(uuid[]) TO app_runtime;
