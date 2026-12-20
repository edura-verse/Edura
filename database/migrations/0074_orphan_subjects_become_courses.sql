-- Courses and subjects were merged in 0071, but its data steps read tables with row-level security
-- and the migrator has no tenant set (FORCE RLS binds it too), so on a database with data they
-- found nothing. They run again here, per institute with its tenant set (same shape as 0014), and
-- only touch what is still missing, so a database where 0071 did work is left as it is.
--  1. Every course is linked to its subject (the course_subject trigger finds or makes it).
--  2. A subject offered to a class of the current year (or a class with no year) with no course
--     for it becomes a course.
--  3. A subject never offered to any class has no course to become, and would vanish now that the
--     Subjects page is gone. It becomes a course with no class yet: it shows on Courses and the
--     owner attaches it to classes with "Add to classes". A subject shared by every campus becomes
--     one course in each campus. A subject that already has a course is left alone.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);

    UPDATE courses SET subject_id = NULL WHERE institution_id = i.id AND subject_id IS NULL;

    INSERT INTO courses (institution_id, campus_id, name, class_id, teacher_user_id, subject_id)
      SELECT cs.institution_id, cs.campus_id, s.name, cs.class_id, cs.teacher_user_id, cs.subject_id
      FROM class_subjects cs
      JOIN subjects s ON s.id = cs.subject_id
      JOIN classes cl ON cl.id = cs.class_id
      WHERE cs.institution_id = i.id
        AND (cl.session_id IS NULL OR EXISTS (
              SELECT 1 FROM academic_sessions y WHERE y.id = cl.session_id AND y.is_current))
        AND NOT EXISTS (SELECT 1 FROM courses c WHERE c.class_id = cs.class_id
                          AND (c.subject_id = cs.subject_id
                               OR lower(btrim(c.name)) = lower(btrim(s.name))));

    INSERT INTO courses (institution_id, campus_id, name, code, subject_id)
      SELECT s.institution_id, c.id, s.name, s.code, s.id
      FROM subjects s
      JOIN campuses c ON c.institution_id = s.institution_id
        AND (s.campus_id IS NULL OR s.campus_id = c.id)
      WHERE s.institution_id = i.id
        AND NOT EXISTS (
          SELECT 1 FROM courses x
          WHERE x.institution_id = s.institution_id AND x.campus_id = c.id
            AND (x.subject_id = s.id OR lower(btrim(x.name)) = lower(btrim(s.name))));
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.org_level', '', true);
END
$do$;
