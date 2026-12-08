CREATE TABLE "api_keys" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"label" text NOT NULL,
	"key_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_status_code" integer,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"url" text NOT NULL,
	"events" text[] NOT NULL,
	"secret_sealed" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"failures_in_row" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_endpoints_tenant_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "letter_counters" (
	"institution_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "letter_counters_institution_id_year_pk" PRIMARY KEY("institution_id","year")
);
--> statement-breakpoint
CREATE TABLE "letter_templates" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"audience" text NOT NULL,
	"body" text NOT NULL,
	"archived_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "letter_templates_key" UNIQUE("institution_id","key")
);
--> statement-breakpoint
CREATE TABLE "letters" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"serial" text NOT NULL,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "letters_serial" UNIQUE("institution_id","serial")
);
--> statement-breakpoint
CREATE TABLE "custom_fields" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"audience" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"options" text[] DEFAULT '{}' NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "custom_fields_key" UNIQUE("institution_id","audience","key")
);
--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_institution_id_endpoint_id_webhook_endpoints_institution_id_id_fk" FOREIGN KEY ("institution_id","endpoint_id") REFERENCES "public"."webhook_endpoints"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "letter_counters" ADD CONSTRAINT "letter_counters_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "letter_templates" ADD CONSTRAINT "letter_templates_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "letters" ADD CONSTRAINT "letters_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "letters" ADD CONSTRAINT "letters_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "letters_user_idx" ON "letters" USING btree ("institution_id","user_id");
--> statement-breakpoint
SELECT enable_tenant_rls('letter_templates'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('letters'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('letters'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('letter_counters'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('custom_fields'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('api_keys'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('webhook_endpoints'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('webhook_deliveries'::regclass);
--> statement-breakpoint
-- Free plan (owner 2026-12-08): no time limit, Basic features, 50 students, 5 teachers, one campus.
INSERT INTO plans (key, name, position, features, limits) VALUES
  ('free', 'Free', 0, '{}', '{"max_campuses": 1, "max_students": 50, "max_teachers": 5}');
--> statement-breakpoint
INSERT INTO pricing_rules (plan_id, effective_from, enrollment_fee_minor, monthly_fee_minor, monthly_min_minor, monthly_max_minor)
  SELECT id, date '2026-01-01', 0, 0, 0, 0 FROM plans WHERE key = 'free';
--> statement-breakpoint
UPDATE plans SET features = array_append(features, 'integrations')
  WHERE key = 'enterprise' AND NOT ('integrations' = ANY (features));
--> statement-breakpoint
-- New permissions for the roles that should have them (per organization, RLS forced on roles).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles,
        unnest(ARRAY['letters:issue', 'letters:manage']) AS p
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin', 'administrator', 'campus_admin')
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'letters:issue' FROM roles
      WHERE institution_id = i.id AND key = 'principal'
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'integrations:manage' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
-- An API key arrives before the tenant is known: resolve it by hash. The function is SECURITY
-- DEFINER and owned by app_migrator, which FORCE row-level security still binds (0001), so with no
-- tenant set it would see nothing. These two policies open exactly one row to that owner and nothing
-- else: the key whose hash the function itself has just put in app.api_key_hash for this transaction.
-- With the setting unset or cleared they match no row. app_runtime and app_platform stay bound.
CREATE POLICY definer_resolve ON api_keys FOR SELECT TO app_migrator
  USING (key_hash = nullif(current_setting('app.api_key_hash', true), ''));
--> statement-breakpoint
CREATE POLICY definer_touch ON api_keys FOR UPDATE TO app_migrator
  USING (key_hash = nullif(current_setting('app.api_key_hash', true), ''))
  WITH CHECK (key_hash = nullif(current_setting('app.api_key_hash', true), ''));
--> statement-breakpoint
CREATE FUNCTION api_key_resolve(p_hash text)
RETURNS TABLE (o_institution_id uuid, o_key_id uuid, o_created_by uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_key uuid;
  v_by uuid;
BEGIN
  PERFORM set_config('app.api_key_hash', p_hash, true);
  UPDATE api_keys SET last_used_at = now()
    WHERE key_hash = p_hash AND revoked_at IS NULL
    RETURNING institution_id, id, created_by INTO v_inst, v_key, v_by;
  PERFORM set_config('app.api_key_hash', '', true);
  IF v_key IS NOT NULL THEN
    RETURN QUERY SELECT v_inst, v_key, v_by;
  END IF;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION api_key_resolve(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION api_key_resolve(text) TO app_runtime;
--> statement-breakpoint
-- The webhook worker asks which organizations have deliveries due, then works inside each tenant.
-- Same shape as org_headcount (0041): visit each institution with its tenant set, collect, then put
-- the caller's tenant back. Oldest waiting first; only deliveries of active endpoints count.
-- One indexed probe per institution: fine for hundreds of schools; past that, keep a due-queue table.
CREATE FUNCTION webhook_due_institutions()
RETURNS TABLE (o_institution_id uuid, o_actor uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  i record;
  v_due timestamptz;
  v_actor uuid;
  l_ids uuid[] := '{}';
  l_actors uuid[] := '{}';
  l_dues timestamptz[] := '{}';
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    -- v_actor: the creator of the endpoint with the oldest due delivery, the worker's actor for that tenant.
    SELECT min(d.next_attempt_at), (array_agg(e.created_by ORDER BY d.next_attempt_at))[1]
      INTO v_due, v_actor
      FROM webhook_deliveries d
      JOIN webhook_endpoints e ON e.institution_id = d.institution_id AND e.id = d.endpoint_id
      WHERE d.institution_id = i.id AND d.status = 'pending' AND d.next_attempt_at <= now() AND e.active;
    IF v_due IS NOT NULL THEN
      l_ids := l_ids || i.id;
      l_actors := l_actors || v_actor;
      l_dues := l_dues || v_due;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  RETURN QUERY
    SELECT t.id, t.actor FROM unnest(l_ids, l_actors, l_dues) AS t(id, actor, due)
    ORDER BY t.due, t.id LIMIT 100;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION webhook_due_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION webhook_due_institutions() TO app_runtime;
