-- Roles (app_migrator, app_runtime, app_platform) are created by the bootstrap step, not here,
-- because their passwords are secrets. This migration runs as app_migrator (table owner).

-- Privileges for everything the migrator creates from now on.
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime, app_platform;
--> statement-breakpoint
-- Apply to tables created by migration 0000 as well.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime, app_platform;
--> statement-breakpoint

-- Tenant isolation: one function so every tenant table gets the same policy shape.
-- Policy: row visible/writable only when institution_id equals the transaction-local tenant.
-- Missing or empty setting => NULL => no rows (fail closed). FORCE makes even the owner obey it.
CREATE FUNCTION enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format($p$CREATE POLICY tenant_isolation ON %s
    USING (institution_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (institution_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, tbl);
  -- Explicit, audited-in-code cross-tenant access for the platform role only.
  EXECUTE format($p$CREATE POLICY platform_all ON %s TO app_platform USING (true) WITH CHECK (true)$p$, tbl);
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION enable_tenant_rls(regclass) FROM PUBLIC;
--> statement-breakpoint

SELECT enable_tenant_rls('memberships');
--> statement-breakpoint
SELECT enable_tenant_rls('roles');
--> statement-breakpoint
SELECT enable_tenant_rls('role_permissions');
--> statement-breakpoint
SELECT enable_tenant_rls('membership_roles');
--> statement-breakpoint
SELECT enable_tenant_rls('audit_log');
--> statement-breakpoint

-- A user may always read their OWN membership rows (needed to list institutions at login,
-- before any tenant is chosen). Read-only, scoped to the verified user id.
CREATE POLICY own_memberships ON memberships FOR SELECT
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint

-- Least privilege beyond the defaults.
REVOKE INSERT, UPDATE, DELETE ON institutions FROM app_runtime;         -- institutions are created/changed by platform only
--> statement-breakpoint
REVOKE ALL ON platform_audit_log FROM app_runtime;                      -- runtime never touches the platform audit log
--> statement-breakpoint
REVOKE UPDATE, DELETE ON audit_log FROM app_runtime, app_platform;      -- append-only
--> statement-breakpoint
REVOKE UPDATE, DELETE ON platform_audit_log FROM app_platform;          -- append-only
