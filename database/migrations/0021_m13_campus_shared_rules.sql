-- Records "shared by all campuses" (campus_id NULL on the org-default tables, spec §3.2):
--  1. Only the owner (super admin) may create one. Other org-wide staff pick a campus.
--  2. A name or code may not clash between a shared record and a campus's own record, nor within
--     one campus (case and outer spaces ignored): "English" shared by all campuses and "english"
--     added by North campus would be two subjects called English in North campus.
-- Both run as the caller, so row-level security limits each check to exactly the rows that can
-- clash: inside a campus, the shared rows plus that campus's own; at organization level, all.

CREATE OR REPLACE FUNCTION campus_shared_owner_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Migrations and platform jobs set no user; they are not limited.
  IF NEW.campus_id IS NULL AND coalesce(current_setting('app.user_id', true), '') <> ''
     AND NOT EXISTS (
       SELECT 1 FROM memberships m
       JOIN membership_roles mr ON mr.membership_id = m.id
       JOIN roles r ON r.id = mr.role_id
       WHERE m.institution_id = NEW.institution_id
         AND m.user_id = current_setting('app.user_id', true)::uuid
         AND m.status = 'active'
         AND r.key = 'owner')
  THEN
    RAISE EXCEPTION 'only the owner can add a record shared by all campuses'
      USING ERRCODE = '42501', CONSTRAINT = 'campus_shared_owner_only';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- TG_ARGV[0]: the name or code column to keep free of clashes.
CREATE OR REPLACE FUNCTION campus_key_clash() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  col text := TG_ARGV[0];
  val text;
  clash boolean;
BEGIN
  EXECUTE format('SELECT ($1).%I::text', col) USING NEW INTO val;
  IF val IS NULL OR btrim(val) = '' THEN
    RETURN NEW;
  END IF;
  EXECUTE format(
    'SELECT EXISTS (SELECT 1 FROM %I WHERE institution_id = $1 AND id <> $2
       AND lower(btrim(%I::text)) = lower(btrim($3))
       AND (campus_id IS NULL OR $4::uuid IS NULL OR campus_id = $4::uuid))',
    TG_TABLE_NAME, col)
    USING NEW.institution_id, NEW.id, val, NEW.campus_id INTO clash;
  IF clash THEN
    RAISE EXCEPTION '%.% "%" is already used', TG_TABLE_NAME, col, val
      USING ERRCODE = '23505', CONSTRAINT = TG_TABLE_NAME || '_' || col || '_campus_clash';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

DO $do$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_sessions', 'terms', 'subjects', 'timetable_periods',
    'calendar_events', 'announcements', 'grade_bands', 'comment_bank', 'aptitude_skills',
    'fee_structures', 'ledger_entries']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF campus_id ON %I
      FOR EACH ROW EXECUTE FUNCTION campus_shared_owner_only()', t || '_shared_owner_only', t);
  END LOOP;
END
$do$;
--> statement-breakpoint

CREATE TRIGGER subjects_name_campus_clash BEFORE INSERT OR UPDATE OF name, campus_id ON subjects
  FOR EACH ROW EXECUTE FUNCTION campus_key_clash('name');
--> statement-breakpoint
CREATE TRIGGER subjects_code_campus_clash BEFORE INSERT OR UPDATE OF code, campus_id ON subjects
  FOR EACH ROW EXECUTE FUNCTION campus_key_clash('code');
--> statement-breakpoint
CREATE TRIGGER aptitude_skills_name_campus_clash BEFORE INSERT OR UPDATE OF name, campus_id ON aptitude_skills
  FOR EACH ROW EXECUTE FUNCTION campus_key_clash('name');
--> statement-breakpoint
-- Courses always belong to one campus: a course code is unique within its campus.
CREATE TRIGGER courses_code_campus_clash BEFORE INSERT OR UPDATE OF code, campus_id ON courses
  FOR EACH ROW EXECUTE FUNCTION campus_key_clash('code');
