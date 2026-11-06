-- Public organization sign-up.
-- The public API runs as app_runtime, which must NOT be able to create institutions in general
-- (institutions are platform-managed). Sign-up needs exactly one cross-tenant act: create one
-- institution, its Owner role and its first administrator. That single act lives in this
-- SECURITY DEFINER function (owned by app_migrator), the only thing app_runtime may call to do it.
-- Tenant isolation (FORCE RLS) still binds the function: it sets the tenant context to the NEW
-- institution for its own inserts and clears it before returning.
CREATE FUNCTION signup_institution(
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
  -- Custom SQLSTATEs let the API map these to stable error codes (SIGNUP_*).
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
REVOKE ALL ON FUNCTION signup_institution(text, text, text, text, text, text, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION signup_institution(text, text, text, text, text, text, text[]) TO app_runtime;
