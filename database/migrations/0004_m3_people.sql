CREATE TABLE "guardian_links" (
	"institution_id" uuid NOT NULL,
	"guardian_user_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"relationship" text DEFAULT 'guardian' NOT NULL,
	CONSTRAINT "guardian_links_guardian_user_id_student_user_id_pk" PRIMARY KEY("guardian_user_id","student_user_id")
);
--> statement-breakpoint
CREATE TABLE "guardians" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"phone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardians_institution_id_user_id_pk" PRIMARY KEY("institution_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "login_identifiers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"username" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "login_identifiers_tenant_username_key" UNIQUE("institution_id","username"),
	CONSTRAINT "login_identifiers_tenant_user_key" UNIQUE("institution_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "students" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "students_institution_id_user_id_pk" PRIMARY KEY("institution_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_status_valid";--> statement-breakpoint
ALTER TABLE "credentials" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guardian_links" ADD CONSTRAINT "guardian_links_institution_id_guardian_user_id_guardians_institution_id_user_id_fk" FOREIGN KEY ("institution_id","guardian_user_id") REFERENCES "public"."guardians"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_links" ADD CONSTRAINT "guardian_links_institution_id_student_user_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "login_identifiers" ADD CONSTRAINT "login_identifiers_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "login_identifiers" ADD CONSTRAINT "login_identifiers_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_status_valid" CHECK ("memberships"."status" in ('invited', 'active', 'suspended', 'removed', 'pending_payment'));--> statement-breakpoint

-- Tenant isolation for the new tables (same policy shape as every other tenant table).
SELECT enable_tenant_rls('login_identifiers');
--> statement-breakpoint
SELECT enable_tenant_rls('students');
--> statement-breakpoint
SELECT enable_tenant_rls('guardians');
--> statement-breakpoint
SELECT enable_tenant_rls('guardian_links');
--> statement-breakpoint

-- Existing institutions: give each the Teacher/Student/Guardian roles and give Owner the new
-- people permissions. FORCE RLS binds even the owner role, so set the tenant per institution.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO roles (institution_id, key, name, is_system)
      VALUES (i.id, 'teacher', 'Teacher', true), (i.id, 'student', 'Student', true),
             (i.id, 'guardian', 'Guardian', true)
      ON CONFLICT (institution_id, key) DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT i.id, r.id, p FROM roles r, unnest(ARRAY['people:read', 'people:manage']) AS p
      WHERE r.institution_id = i.id AND r.key = 'owner'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint

-- New organizations created through public sign-up get the same roles (replaces 0003's function).
CREATE OR REPLACE FUNCTION signup_institution(
  p_slug text,
  p_legal_name text,
  p_type text,
  p_email text,
  p_display_name text,
  p_password_hash text,
  p_permissions text[]
) RETURNS TABLE (o_institution_id uuid, o_user_id uuid, o_membership_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_user uuid;
  v_role uuid;
  v_mem uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN
    RAISE EXCEPTION 'email unavailable' USING ERRCODE = 'EDU01';
  END IF;
  IF EXISTS (SELECT 1 FROM institutions WHERE slug = p_slug) THEN
    RAISE EXCEPTION 'school code unavailable' USING ERRCODE = 'EDU02';
  END IF;

  INSERT INTO institutions (slug, legal_name, type, status)
    VALUES (p_slug, p_legal_name, p_type, 'active') RETURNING id INTO v_inst;
  PERFORM set_config('app.tenant_id', v_inst::text, true);

  INSERT INTO users (email, display_name) VALUES (p_email, p_display_name) RETURNING id INTO v_user;
  INSERT INTO credentials (user_id, password_hash) VALUES (v_user, p_password_hash);

  INSERT INTO roles (institution_id, key, name, is_system, requires_mfa)
    VALUES (v_inst, 'owner', 'Owner', true, true) RETURNING id INTO v_role;
  INSERT INTO role_permissions (institution_id, role_id, permission_key)
    SELECT v_inst, v_role, unnest(p_permissions);
  INSERT INTO roles (institution_id, key, name, is_system)
    VALUES (v_inst, 'teacher', 'Teacher', true), (v_inst, 'student', 'Student', true),
           (v_inst, 'guardian', 'Guardian', true);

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
