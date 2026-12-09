-- Public API (owner request 2026-12-09): each key reads only the lists it was given, and calls are
-- counted per key, endpoint and day. Keys made before this keep the six lists they could read;
-- exam results are opt-in.
ALTER TABLE "api_keys" ADD COLUMN "scopes" text[];--> statement-breakpoint
DO $do$
DECLARE
  i record;
BEGIN
  -- api_keys FORCES row-level security: set the tenant, or the update silently changes nothing.
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE api_keys SET scopes = '{students,staff,classes,attendance,fee_vouchers,payments}'
      WHERE institution_id = i.id AND scopes IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "scopes" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_scopes_check" CHECK (
  cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['students','staff','classes','attendance','fee_vouchers','payments','exams']::text[]
);--> statement-breakpoint
CREATE TABLE "api_key_usage" (
  "institution_id" uuid NOT NULL,
  "key_id" uuid NOT NULL,
  "day" date NOT NULL,
  "endpoint" text NOT NULL,
  "calls" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "api_key_usage_pk" PRIMARY KEY ("key_id", "day", "endpoint")
);--> statement-breakpoint
ALTER TABLE "api_key_usage" ADD CONSTRAINT "api_key_usage_key_id_api_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "api_keys"("id") ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "api_key_usage" ADD CONSTRAINT "api_key_usage_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id");--> statement-breakpoint
SELECT enable_tenant_rls('api_key_usage'::regclass);--> statement-breakpoint
-- The resolver also says which lists the key may read.
DROP FUNCTION api_key_resolve(text);--> statement-breakpoint
CREATE FUNCTION api_key_resolve(p_hash text)
RETURNS TABLE (o_institution_id uuid, o_key_id uuid, o_created_by uuid, o_scopes text[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_key uuid;
  v_by uuid;
  v_scopes text[];
BEGIN
  PERFORM set_config('app.api_key_hash', p_hash, true);
  UPDATE api_keys SET last_used_at = now()
    WHERE key_hash = p_hash AND revoked_at IS NULL
    RETURNING institution_id, id, created_by, scopes INTO v_inst, v_key, v_by, v_scopes;
  PERFORM set_config('app.api_key_hash', '', true);
  IF v_key IS NOT NULL THEN
    RETURN QUERY SELECT v_inst, v_key, v_by, v_scopes;
  END IF;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION api_key_resolve(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION api_key_resolve(text) TO app_runtime;
