ALTER TABLE "courses" ADD COLUMN "subject_id" uuid;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Courses are the one thing people manage; subjects follow from them (owner decision 2026-12-18).
-- A course's subject is the subject of the same name (case and outer spaces ignored) shared by
-- every campus or owned by the course's campus, made in that campus when there is none. Runs as
-- the caller, so row-level security limits the search to the subjects that campus can see.
CREATE OR REPLACE FUNCTION course_subject() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v uuid;
BEGIN
  IF NEW.subject_id IS NULL OR (TG_OP = 'UPDATE' AND (NEW.name IS DISTINCT FROM OLD.name
     OR NEW.campus_id IS DISTINCT FROM OLD.campus_id)) THEN
    SELECT s.id INTO v FROM subjects s
      WHERE s.institution_id = NEW.institution_id
        AND lower(btrim(s.name)) = lower(btrim(NEW.name))
        AND (s.campus_id IS NULL OR s.campus_id = NEW.campus_id)
      ORDER BY s.campus_id NULLS LAST LIMIT 1;
    IF v IS NULL THEN
      INSERT INTO subjects (institution_id, campus_id, name)
        VALUES (NEW.institution_id, NEW.campus_id, btrim(NEW.name)) RETURNING id INTO v;
    END IF;
    NEW.subject_id := v;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER courses_subject BEFORE INSERT OR UPDATE OF name, campus_id, subject_id ON courses
  FOR EACH ROW EXECUTE FUNCTION course_subject();
--> statement-breakpoint
-- A class studies a subject (class_subjects: what exams, report cards and the timetable generator
-- read) exactly when it has a course in it. Kept here so no code path can let the two drift.
-- The course's teacher is the subject's teacher; the generator's settings on the row are kept.
CREATE OR REPLACE FUNCTION course_class_subject() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.class_id IS NOT NULL AND OLD.subject_id IS NOT NULL
     AND (TG_OP = 'DELETE' OR OLD.class_id IS DISTINCT FROM NEW.class_id
          OR OLD.subject_id IS DISTINCT FROM NEW.subject_id) THEN
    DELETE FROM class_subjects cs
      WHERE cs.class_id = OLD.class_id AND cs.subject_id = OLD.subject_id
        AND NOT EXISTS (SELECT 1 FROM courses c WHERE c.class_id = OLD.class_id
                          AND c.subject_id = OLD.subject_id AND c.id <> OLD.id);
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.class_id IS NOT NULL AND NEW.subject_id IS NOT NULL THEN
    INSERT INTO class_subjects (institution_id, campus_id, class_id, subject_id, teacher_user_id)
      VALUES (NEW.institution_id, NEW.campus_id, NEW.class_id, NEW.subject_id, NEW.teacher_user_id)
      ON CONFLICT (class_id, subject_id) DO UPDATE SET teacher_user_id =
        CASE WHEN TG_OP = 'UPDATE' AND NEW.teacher_user_id IS DISTINCT FROM OLD.teacher_user_id
             THEN EXCLUDED.teacher_user_id
             ELSE coalesce(EXCLUDED.teacher_user_id, class_subjects.teacher_user_id) END;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER courses_class_subject AFTER INSERT OR UPDATE OF class_id, subject_id, teacher_user_id
  OR DELETE ON courses FOR EACH ROW EXECUTE FUNCTION course_class_subject();
--> statement-breakpoint
-- Existing courses: link each to its subject by name (the triggers above do the work).
UPDATE courses SET subject_id = NULL;
--> statement-breakpoint
-- A subject offered to a class of the current year (or a class with no year) with no course for it
-- becomes a course, so nothing that was set up is lost when the Subjects page goes. Past years
-- keep their class subjects as they are, for their exams and report cards.
INSERT INTO courses (institution_id, campus_id, name, class_id, teacher_user_id, subject_id)
  SELECT cs.institution_id, cs.campus_id, s.name, cs.class_id, cs.teacher_user_id, cs.subject_id
  FROM class_subjects cs
  JOIN subjects s ON s.id = cs.subject_id
  JOIN classes cl ON cl.id = cs.class_id
  WHERE (cl.session_id IS NULL OR EXISTS (
          SELECT 1 FROM academic_sessions y WHERE y.id = cl.session_id AND y.is_current))
    AND NOT EXISTS (SELECT 1 FROM courses c WHERE c.class_id = cs.class_id
                      AND (c.subject_id = cs.subject_id
                           OR lower(btrim(c.name)) = lower(btrim(s.name))));
