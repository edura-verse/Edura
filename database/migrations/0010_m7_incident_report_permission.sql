-- Custom SQL migration file, put your code below! ---- Existing institutions: Owner and Teacher may report incidents.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT i.id, r.id, 'incidents:report' FROM roles r
      WHERE r.institution_id = i.id AND r.key IN ('owner', 'teacher')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
