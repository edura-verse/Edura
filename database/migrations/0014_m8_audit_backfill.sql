-- Entries written before campuses existed belong to the organization's Main campus.
-- FORCE RLS binds the migrator too, so the update runs per organization with its tenant set
-- (same shape as the 0011 backfill). Idempotent: only NULL rows are touched.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    UPDATE audit_log l SET campus_id = c.id
      FROM campuses c
      WHERE c.institution_id = l.institution_id AND c.code = 'main'
        AND l.institution_id = i.id AND l.campus_id IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.org_level', '', true);
END
$do$;
