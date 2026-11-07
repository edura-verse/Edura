-- Campus isolation inside one organization (spec §4.3). RESTRICTIVE + TO app_runtime: these only
-- ever narrow tenant_isolation, and the audited platform role and the migrator are unaffected.
-- Inside a campus: app.campus_id = that campus. Organization level: app.org_level = 'on'.
CREATE FUNCTION enable_campus_rls(tbl regclass, org_default boolean) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  here text := $$campus_id = nullif(current_setting('app.campus_id', true), '')::uuid$$;
  org text := $$current_setting('app.org_level', true) = 'on'$$;
BEGIN
  IF org_default THEN
    EXECUTE format('CREATE POLICY campus_read ON %s AS RESTRICTIVE FOR SELECT TO app_runtime USING (campus_id IS NULL OR %s OR %s)', tbl, org, here);
    EXECUTE format('CREATE POLICY campus_insert ON %s AS RESTRICTIVE FOR INSERT TO app_runtime WITH CHECK (%s OR %s)', tbl, org, here);
    EXECUTE format('CREATE POLICY campus_update ON %s AS RESTRICTIVE FOR UPDATE TO app_runtime USING (%s OR %s) WITH CHECK (%s OR %s)', tbl, org, here, org, here);
    EXECUTE format('CREATE POLICY campus_delete ON %s AS RESTRICTIVE FOR DELETE TO app_runtime USING (%s OR %s)', tbl, org, here);
  ELSE
    EXECUTE format('CREATE POLICY campus_all ON %s AS RESTRICTIVE FOR ALL TO app_runtime USING (%s OR %s) WITH CHECK (%s OR %s)', tbl, org, here, org, here);
  END IF;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION enable_campus_rls(regclass, boolean) FROM PUBLIC;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['aptitude_ratings', 'assessments',
  'attendance', 'book_loans', 'books', 'class_attendance', 'class_attendance_days',
  'class_enrolments', 'class_subjects', 'classes', 'courses', 'enrollments', 'exam_marks',
  'exam_papers', 'exams', 'fee_adjustments', 'fee_payments', 'fee_vouchers', 'homework',
  'homework_submissions', 'incidents', 'notification_deliveries', 'notifications', 'promotions',
  'requisitions', 'results', 'rooms', 'sections', 'staff_attendance', 'students',
  'teacher_remarks', 'timetable_entries']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, true) FROM unnest(ARRAY['academic_sessions',
  'announcements', 'aptitude_skills', 'calendar_events', 'comment_bank', 'fee_structures',
  'grade_bands', 'ledger_entries', 'roles', 'subjects', 'terms', 'timetable_periods']) AS t;
