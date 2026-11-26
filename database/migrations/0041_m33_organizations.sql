-- Organizations (owner request 2026-11-26): Organization -> Institutes -> Campuses. Each institution
-- stays its own tenant (RLS boundary). The organization groups them under Super Admins (who hold the
-- Owner role in every institute) and pays one subscription. Every existing institution becomes a
-- one-institute organization with the same id, its Owners as Super Admins.
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_admins" (
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_admins_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "organization_admins" ADD CONSTRAINT "organization_admins_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_admins" ADD CONSTRAINT "organization_admins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- One organization per existing institution, sharing its id.
INSERT INTO organizations (id, name, created_at) SELECT id, legal_name, created_at FROM institutions;--> statement-breakpoint
ALTER TABLE "institutions" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
UPDATE institutions SET organization_id = id;--> statement-breakpoint
ALTER TABLE "institutions" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "institutions_organization_idx" ON "institutions" ("organization_id");--> statement-breakpoint

-- The organization of the tenant this transaction runs in (institutions has no RLS).
CREATE FUNCTION current_org_id() RETURNS uuid LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $fn$
  SELECT organization_id FROM institutions
  WHERE id = nullif(current_setting('app.tenant_id', true), '')::uuid
$fn$;
--> statement-breakpoint

-- Organizations: names are as readable as institution names; only the own organization can be
-- renamed. Rows are created by the platform role or SECURITY DEFINER functions (owner, not forced).
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_read ON organizations FOR SELECT TO app_runtime USING (true);--> statement-breakpoint
CREATE POLICY org_rename ON organizations FOR UPDATE TO app_runtime
  USING (id = current_org_id()) WITH CHECK (id = current_org_id());--> statement-breakpoint
CREATE POLICY platform_all ON organizations TO app_platform USING (true) WITH CHECK (true);--> statement-breakpoint
REVOKE INSERT, DELETE ON organizations FROM app_runtime;--> statement-breakpoint

-- Super Admins: visible and changeable only inside the own organization (the API also checks the
-- caller is a Super Admin before any change).
ALTER TABLE organization_admins ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON organization_admins TO app_runtime
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());--> statement-breakpoint
CREATE POLICY platform_all ON organization_admins TO app_platform USING (true) WITH CHECK (true);--> statement-breakpoint

-- One subscription per organization: every institute of the organization reads the same row.
ALTER TABLE "subscriptions" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
DO $do$
DECLARE
  i record;
BEGIN
  -- subscriptions, roles, role_permissions, memberships FORCE row-level security: set the tenant.
  FOR i IN SELECT id, organization_id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE subscriptions SET organization_id = i.organization_id WHERE institution_id = i.id;
    -- Today's Owners become the Super Admins of their one-institute organization.
    INSERT INTO organization_admins (organization_id, user_id)
      SELECT i.organization_id, m.user_id FROM memberships m
      JOIN membership_roles mr ON mr.membership_id = m.id AND mr.institution_id = m.institution_id
      JOIN roles r ON r.id = mr.role_id AND r.institution_id = mr.institution_id
      WHERE m.institution_id = i.id AND r.key = 'owner'
      ON CONFLICT DO NOTHING;
    -- Plan changes and payments are the Super Admin's (new permission billing:manage, Owner only).
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'billing:manage' FROM roles
      WHERE institution_id = i.id AND key = 'owner'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "organization_id" SET DEFAULT current_org_id();--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_unique" UNIQUE("organization_id");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY org_shared ON subscriptions TO app_runtime
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());--> statement-breakpoint
CREATE POLICY org_read ON subscription_events FOR SELECT TO app_runtime
  USING (institution_id IN (SELECT id FROM institutions WHERE organization_id = current_org_id()));--> statement-breakpoint

-- More than one institute is an Enterprise feature.
UPDATE plans SET features = array_append(features, 'organizations')
  WHERE key = 'enterprise' AND NOT ('organizations' = ANY (features));--> statement-breakpoint

-- Plan limits count the whole organization. Counts every institute of the caller's organization
-- (the tenant is switched per institute and restored), so a second institute cannot dodge a cap.
CREATE FUNCTION org_headcount()
RETURNS TABLE (o_institution_id uuid, o_students int, o_active_students int, o_teachers int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_org uuid := current_org_id();
  v_tenant text := current_setting('app.tenant_id', true);
  i record;
BEGIN
  IF v_org IS NULL THEN
    RETURN;
  END IF;
  FOR i IN SELECT id FROM institutions WHERE organization_id = v_org LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    RETURN QUERY
      SELECT i.id,
        count(DISTINCT m.id) FILTER (WHERE r.key = 'student' AND m.status IN ('active', 'pending_payment'))::int,
        count(DISTINCT m.id) FILTER (WHERE r.key = 'student' AND m.status = 'active')::int,
        count(DISTINCT m.id) FILTER (WHERE r.key = 'teacher' AND m.status = 'active')::int
      FROM memberships m
      JOIN membership_roles mr ON mr.membership_id = m.id AND mr.institution_id = m.institution_id
      JOIN roles r ON r.id = mr.role_id AND r.institution_id = m.institution_id
      WHERE m.institution_id = i.id;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION org_headcount() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION org_headcount() TO app_runtime;--> statement-breakpoint

-- A Super Admin adds an institute to their organization: the institution, its main campus and
-- system roles, and an Owner membership for every Super Admin. The caller must be a Super Admin of
-- the organization of the tenant it runs in (app.tenant_id / app.user_id, set by the API from the
-- verified session). The plan check (Enterprise) is done by the API before calling.
CREATE FUNCTION create_institute(
  p_slug text, p_legal_name text, p_type text, p_permissions text[], p_teacher_permissions text[]
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_org uuid := current_org_id();
  v_actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_tenant text := current_setting('app.tenant_id', true);
  v_campus text := current_setting('app.campus_id', true);
  v_inst uuid;
  v_owner uuid;
  v_teacher uuid;
  a record;
  v_mem uuid;
BEGIN
  IF v_org IS NULL OR v_actor IS NULL
     OR NOT EXISTS (SELECT 1 FROM organization_admins WHERE organization_id = v_org AND user_id = v_actor) THEN
    RAISE EXCEPTION 'not a super admin' USING ERRCODE = 'EDU03';
  END IF;
  IF EXISTS (SELECT 1 FROM institutions WHERE slug = p_slug) THEN
    RAISE EXCEPTION 'school code unavailable' USING ERRCODE = 'EDU02';
  END IF;

  INSERT INTO institutions (organization_id, slug, legal_name, type, status)
    VALUES (v_org, p_slug, p_legal_name, p_type, 'active') RETURNING id INTO v_inst;
  PERFORM set_config('app.tenant_id', v_inst::text, true);
  PERFORM set_config('app.campus_id', '', true);
  INSERT INTO campuses (institution_id, name, code) VALUES (v_inst, 'Main campus', 'main');

  INSERT INTO roles (institution_id, key, name, is_system, requires_mfa)
    VALUES (v_inst, 'owner', 'Owner', true, true) RETURNING id INTO v_owner;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_owner, unnest(p_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'teacher', 'Teacher', true) RETURNING id INTO v_teacher;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_teacher, unnest(p_teacher_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'student', 'Student', true), (v_inst, 'guardian', 'Guardian', true);

  FOR a IN SELECT user_id FROM organization_admins WHERE organization_id = v_org LOOP
    INSERT INTO memberships (institution_id, user_id) VALUES (v_inst, a.user_id) RETURNING id INTO v_mem;
    INSERT INTO membership_roles (institution_id, membership_id, role_id) VALUES (v_inst, v_mem, v_owner);
  END LOOP;

  INSERT INTO audit_log (institution_id, actor_user_id, action, entity_type, entity_id)
    VALUES (v_inst, v_actor, 'institution.created', 'institution', v_inst::text);
  INSERT INTO platform_audit_log (actor, action, reason, target_institution_id)
    VALUES ('super-admin:' || v_actor::text, 'institution.created', 'institute added to organization ' || v_org::text, v_inst);

  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.campus_id', coalesce(v_campus, ''), true);
  RETURN v_inst;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION create_institute(text, text, text, text[], text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION create_institute(text, text, text, text[], text[]) TO app_runtime;--> statement-breakpoint

-- Sign-up now also creates the organization and makes the first administrator its Super Admin
-- (same 8-argument function as 0011, plus the organization rows).
CREATE OR REPLACE FUNCTION signup_institution(
  p_slug text, p_legal_name text, p_type text, p_email text, p_display_name text,
  p_password_hash text, p_permissions text[], p_teacher_permissions text[]
) RETURNS TABLE (o_institution_id uuid, o_user_id uuid, o_membership_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_org uuid;
  v_inst uuid;
  v_user uuid;
  v_role uuid;
  v_teacher uuid;
  v_mem uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN
    RAISE EXCEPTION 'email unavailable' USING ERRCODE = 'EDU01';
  END IF;
  IF EXISTS (SELECT 1 FROM institutions WHERE slug = p_slug) THEN
    RAISE EXCEPTION 'school code unavailable' USING ERRCODE = 'EDU02';
  END IF;

  INSERT INTO organizations (name) VALUES (p_legal_name) RETURNING id INTO v_org;
  INSERT INTO institutions (organization_id, slug, legal_name, type, status)
    VALUES (v_org, p_slug, p_legal_name, p_type, 'active') RETURNING id INTO v_inst;
  PERFORM set_config('app.tenant_id', v_inst::text, true);
  PERFORM set_config('app.campus_id', '', true);
  INSERT INTO campuses (institution_id, name, code) VALUES (v_inst, 'Main campus', 'main');

  INSERT INTO users (email, display_name) VALUES (p_email, p_display_name) RETURNING id INTO v_user;
  INSERT INTO credentials (user_id, password_hash) VALUES (v_user, p_password_hash);
  INSERT INTO organization_admins (organization_id, user_id) VALUES (v_org, v_user);

  INSERT INTO roles (institution_id, key, name, is_system, requires_mfa)
    VALUES (v_inst, 'owner', 'Owner', true, true) RETURNING id INTO v_role;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_role, unnest(p_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'teacher', 'Teacher', true) RETURNING id INTO v_teacher;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_teacher, unnest(p_teacher_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'student', 'Student', true), (v_inst, 'guardian', 'Guardian', true);

  INSERT INTO memberships (institution_id, user_id) VALUES (v_inst, v_user) RETURNING id INTO v_mem;
  INSERT INTO membership_roles (institution_id, membership_id, role_id) VALUES (v_inst, v_mem, v_role);

  INSERT INTO audit_log (institution_id, actor_user_id, action, entity_type, entity_id)
    VALUES (v_inst, v_user, 'institution.signed_up', 'institution', v_inst::text);
  INSERT INTO platform_audit_log (actor, action, reason, target_institution_id)
    VALUES ('self-signup', 'institution.signed_up', 'public organization sign-up', v_inst);

  PERFORM set_config('app.tenant_id', '', true);
  RETURN QUERY SELECT v_inst, v_user, v_mem;
END
$fn$;
--> statement-breakpoint

-- An Institute Administrator runs the whole institute, so like the Owner may add records shared by
-- all its campuses (0021 rule 1; same function, one more role key).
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
         AND r.key IN ('owner', 'institute_admin'))
  THEN
    RAISE EXCEPTION 'only the owner can add a record shared by all campuses'
      USING ERRCODE = '42501', CONSTRAINT = 'campus_shared_owner_only';
  END IF;
  RETURN NEW;
END
$$;
