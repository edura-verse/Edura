-- Migration 0016 ran its two data fixes as app_migrator with no tenant set. roles and
-- role_permissions FORCE row-level security (0001), so both statements matched nothing and changed
-- nothing: existing Owners never got campuses:manage and stamped template roles stayed stamped.
-- Redone the way 0011 does data moves: per organization, with the tenant set for the transaction.
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    -- Standard (template) roles are shared definitions, one per organization (spec §4.1).
    UPDATE roles SET campus_id = NULL
      WHERE institution_id = i.id AND is_system AND campus_id IS NOT NULL;
    -- Owners hold every permission; campuses:manage arrived in 0016.
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'campuses:manage' FROM roles
      WHERE institution_id = i.id AND key = 'owner'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
