ALTER TABLE "classes" DROP CONSTRAINT "classes_tenant_name_key";--> statement-breakpoint
ALTER TABLE "sections" DROP CONSTRAINT "sections_tenant_name_key";--> statement-breakpoint
ALTER TABLE "classes" ADD COLUMN "session_id" uuid;--> statement-breakpoint
ALTER TABLE "sections" ADD COLUMN "session_id" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "placement_session_id" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "placement_class_id" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "placement_roll_no" text;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_institution_id_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_institution_id_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_institution_id_placement_session_id_academic_sessions_institution_id_id_fk" FOREIGN KEY ("institution_id","placement_session_id") REFERENCES "public"."academic_sessions"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_institution_id_placement_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","placement_class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_tenant_name_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","session_id","name");--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_tenant_name_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","session_id","name");--> statement-breakpoint
-- Existing sections and classes join the academic year that is current for their campus (or the
-- organization-wide current year). FORCE RLS binds the migrator too, so the tenant is set per
-- organization (see 0017). Rows stay NULL where no year exists yet; the screens offer to fix that.
-- Duplicate roll nos. among enrolled students are cleared (kept on the oldest row) so the new
-- unique index can be built.
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE sections s SET session_id = (
      SELECT a.id FROM academic_sessions a
      WHERE a.institution_id = s.institution_id AND a.is_current
        AND (a.campus_id = s.campus_id OR a.campus_id IS NULL)
      ORDER BY a.campus_id NULLS LAST LIMIT 1)
    WHERE s.institution_id = i.id AND s.session_id IS NULL;
    UPDATE classes c SET session_id = s.session_id
      FROM sections s
      WHERE c.institution_id = i.id AND s.id = c.section_id AND c.session_id IS NULL;
    UPDATE class_enrolments e SET roll_no = NULL
      WHERE e.institution_id = i.id AND e.status = 'enrolled' AND e.roll_no IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM class_enrolments o
          WHERE o.class_id = e.class_id AND o.session_id = e.session_id AND o.status = 'enrolled'
            AND o.roll_no = e.roll_no AND (o.created_at, o.id) < (e.created_at, e.id));
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
CREATE UNIQUE INDEX "class_enrolments_roll_key" ON "class_enrolments" USING btree ("class_id","session_id","roll_no") WHERE "class_enrolments"."status" = 'enrolled' and "class_enrolments"."roll_no" is not null;--> statement-breakpoint
-- A student added with a class and roll no. is placed in that class the moment their membership
-- becomes active, whichever path activates it (payment approval, Users & Roles, local dev script).
-- Owned by app_migrator; sets the tenant for its own statements and restores the caller's.
-- A roll no. taken in the meantime is dropped rather than blocking the activation.
CREATE OR REPLACE FUNCTION place_student_on_activation() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_prev text := current_setting('app.tenant_id', true);
BEGIN
  PERFORM set_config('app.tenant_id', NEW.institution_id::text, true);
  INSERT INTO class_enrolments (institution_id, campus_id, session_id, class_id, student_user_id, roll_no)
    SELECT s.institution_id, c.campus_id, s.placement_session_id, s.placement_class_id, s.user_id,
      CASE WHEN EXISTS (
        SELECT 1 FROM class_enrolments e
        WHERE e.class_id = s.placement_class_id AND e.session_id = s.placement_session_id
          AND e.status = 'enrolled' AND e.roll_no = s.placement_roll_no
      ) THEN NULL ELSE s.placement_roll_no END
    FROM students s
    JOIN classes c ON c.institution_id = s.institution_id AND c.id = s.placement_class_id
    WHERE s.institution_id = NEW.institution_id AND s.user_id = NEW.user_id
      AND s.placement_session_id IS NOT NULL
    ON CONFLICT (session_id, student_user_id) DO NOTHING;
  UPDATE students
    SET placement_session_id = NULL, placement_class_id = NULL, placement_roll_no = NULL
    WHERE institution_id = NEW.institution_id AND user_id = NEW.user_id
      AND placement_class_id IS NOT NULL;
  PERFORM set_config('app.tenant_id', coalesce(v_prev, ''), true);
  RETURN NULL;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION place_student_on_activation() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER memberships_place_student
  AFTER UPDATE OF status ON memberships
  FOR EACH ROW WHEN (NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active')
  EXECUTE FUNCTION place_student_on_activation();
