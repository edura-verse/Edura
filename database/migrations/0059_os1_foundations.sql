CREATE TABLE "approval_actions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"request_id" uuid NOT NULL,
	"action" text NOT NULL,
	"step" smallint DEFAULT 0 NOT NULL,
	"actor_user_id" uuid,
	"on_behalf_of" uuid,
	"target_user_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_actions_action" CHECK ("approval_actions"."action" in ('approve', 'reject', 'comment', 'delegate', 'escalate', 'cancel'))
);
--> statement-breakpoint
CREATE TABLE "approval_delegations" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_delegations_window" CHECK ("approval_delegations"."to_date" >= "approval_delegations"."from_date"),
	CONSTRAINT "approval_delegations_other" CHECK ("approval_delegations"."from_user_id" <> "approval_delegations"."to_user_id")
);
--> statement-breakpoint
CREATE TABLE "approval_policies" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"steps" jsonb NOT NULL,
	"escalate_after_days" smallint,
	"allow_same_approver" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_policies_days" CHECK ("approval_policies"."escalate_after_days" is null or "approval_policies"."escalate_after_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"amount_minor" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"current_step" smallint DEFAULT 0 NOT NULL,
	"steps" jsonb NOT NULL,
	"allow_same_approver" boolean DEFAULT false NOT NULL,
	"escalate_after_days" smallint,
	"step_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"escalated_at" timestamp with time zone,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "approval_requests_status" CHECK ("approval_requests"."status" in ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "approval_requests_amount" CHECK ("approval_requests"."amount_minor" is null or "approval_requests"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"max_attempts" smallint DEFAULT 6 NOT NULL,
	"last_error" text,
	"idempotency_key" text,
	"locked_until" timestamp with time zone,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "jobs_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "jobs_status" CHECK ("jobs"."status" in ('queued', 'running', 'done', 'failed', 'dead')),
	CONSTRAINT "jobs_attempts" CHECK ("jobs"."max_attempts" between 1 and 10 and "jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "provider_credentials" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"key_name" text NOT NULL,
	"ciphertext" text NOT NULL,
	"last4" text NOT NULL,
	"set_by" uuid,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_webhook_events" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text,
	"payload" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_request_id_approval_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_credentials" ADD CONSTRAINT "provider_credentials_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_webhook_events" ADD CONSTRAINT "provider_webhook_events_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_actions_request_idx" ON "approval_actions" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX "approval_delegations_to_idx" ON "approval_delegations" USING btree ("institution_id","to_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_policies_kind_key" ON "approval_policies" USING btree ("institution_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_pending_key" ON "approval_requests" USING btree ("institution_id","kind","subject_id") WHERE "approval_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("institution_id","status","created_at");--> statement-breakpoint
CREATE INDEX "approval_requests_requester_idx" ON "approval_requests" USING btree ("institution_id","requested_by");--> statement-breakpoint
CREATE INDEX "jobs_due_idx" ON "jobs" USING btree ("status","run_at") WHERE "jobs"."status" in ('queued', 'failed', 'running');--> statement-breakpoint
CREATE INDEX "jobs_tenant_status_idx" ON "jobs" USING btree ("institution_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_credentials_key" ON "provider_credentials" USING btree ("institution_id","provider","key_name");--> statement-breakpoint
CREATE INDEX "provider_credentials_provider_idx" ON "provider_credentials" USING btree ("institution_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_webhook_events_key" ON "provider_webhook_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "provider_webhook_events_tenant_idx" ON "provider_webhook_events" USING btree ("institution_id","received_at");
--> statement-breakpoint
-- Stage 1 (School OS): row-level security on every new table. Tenant isolation everywhere; campus
-- isolation on what belongs to a campus (an approval request and its actions) and on jobs, where a
-- NULL campus means organization level and is visible from every campus.
SELECT enable_tenant_rls('approval_policies'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('approval_requests'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('approval_requests'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('approval_actions'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('approval_actions'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('approval_delegations'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('jobs'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('jobs'::regclass, true);
--> statement-breakpoint
SELECT enable_tenant_rls('provider_credentials'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('provider_webhook_events'::regclass);
--> statement-breakpoint
-- The approval trail is append-only, like payments and adjustments (0008).
REVOKE UPDATE, DELETE ON approval_actions FROM app_runtime, app_platform;
--> statement-breakpoint
-- A decided request never changes again, and what it is about never changes at all: the database
-- refuses it, whatever the application does.
CREATE FUNCTION approval_requests_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'approval request % is already %', OLD.id, OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.kind <> OLD.kind OR NEW.subject_id <> OLD.subject_id OR NEW.requested_by <> OLD.requested_by
     OR NEW.steps <> OLD.steps OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.campus_id <> OLD.campus_id OR NEW.institution_id <> OLD.institution_id THEN
    RAISE EXCEPTION 'approval request % cannot change what it asks', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER approval_requests_guard BEFORE UPDATE ON approval_requests
  FOR EACH ROW EXECUTE FUNCTION approval_requests_guard();
--> statement-breakpoint
-- The job worker asks which organizations have a job due, then works inside each one with that
-- tenant set (same shape as webhook_due_institutions, 0051). A job is due when it is queued or
-- failed and its run_at has come, or it is "running" but its lease ran out (the worker died).
CREATE FUNCTION jobs_due_institutions()
RETURNS TABLE (o_institution_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_org text := current_setting('app.org_level', true);
  i record;
  l_ids uuid[] := '{}';
BEGIN
  PERFORM set_config('app.org_level', 'on', true);
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    IF EXISTS (
      SELECT 1 FROM jobs j
      WHERE j.institution_id = i.id AND (
        (j.status IN ('queued', 'failed') AND j.run_at <= now())
        OR (j.status = 'running' AND j.locked_until < now()))
    ) THEN
      l_ids := l_ids || i.id;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_org, ''), true);
  RETURN QUERY SELECT t.id FROM unnest(l_ids) AS t(id) ORDER BY t.id LIMIT 100;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION jobs_due_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION jobs_due_institutions() TO app_runtime;
--> statement-breakpoint
-- Every institution id, for the worker's scheduler (one scheduled job per institution per period).
CREATE FUNCTION jobs_institution_ids()
RETURNS TABLE (id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$ SELECT i.id FROM institutions i ORDER BY i.id $fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION jobs_institution_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION jobs_institution_ids() TO app_runtime;
--> statement-breakpoint
-- New permission approvals:manage (Approval Rules): Owner and Institute Administrator. Roles have
-- row-level security forced, so each institution is visited with its own tenant set (see 0011, 0051).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'approvals:manage' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;

