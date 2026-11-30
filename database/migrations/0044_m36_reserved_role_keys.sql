-- Built-in role keys (owner, institute_admin, the staff templates, teacher/student/guardian) mean
-- "Edura's own role" only (security audit, reserved-role-key-squatting). A custom role can no longer
-- take one (POST /roles), and every key check also requires is_system.

-- 0041 rule, now only on Edura's own Owner / Institute Administrator role.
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
         AND r.is_system
         AND r.key IN ('owner', 'institute_admin'))
  THEN
    RAISE EXCEPTION 'only the owner can add a record shared by all campuses'
      USING ERRCODE = '42501', CONSTRAINT = 'campus_shared_owner_only';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- A custom role that already took a built-in key keeps its name, permissions and holders but gets
-- a key of its own, so the real role can still be created. FORCE RLS binds the migrator: set the
-- tenant per institution.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE roles SET key = key || '_custom_' || left(replace(id::text, '-', ''), 6)
      WHERE institution_id = i.id AND NOT is_system
        AND key IN ('owner', 'teacher', 'student', 'guardian', 'institute_admin', 'administrator',
                    'campus_admin', 'principal', 'accountant', 'librarian');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
