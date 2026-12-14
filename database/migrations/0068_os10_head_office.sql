CREATE TABLE "franchise_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "franchise_adjustments_key" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "franchise_adjustments_nonzero" CHECK ("franchise_adjustments"."amount_minor" <> 0)
);
--> statement-breakpoint
CREATE TABLE "franchise_agreements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"institution_id" uuid NOT NULL,
	"royalty_bps" integer DEFAULT 0 NOT NULL,
	"per_student_minor" integer DEFAULT 0 NOT NULL,
	"billing_day" smallint DEFAULT 1 NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "franchise_agreements_bps" CHECK ("franchise_agreements"."royalty_bps" between 0 and 10000),
	CONSTRAINT "franchise_agreements_student" CHECK ("franchise_agreements"."per_student_minor" >= 0),
	CONSTRAINT "franchise_agreements_day" CHECK ("franchise_agreements"."billing_day" between 1 and 28),
	CONSTRAINT "franchise_agreements_some_rate" CHECK ("franchise_agreements"."royalty_bps" > 0 or "franchise_agreements"."per_student_minor" > 0),
	CONSTRAINT "franchise_agreements_dates" CHECK ("franchise_agreements"."ends_on" is null or "franchise_agreements"."ends_on" >= "franchise_agreements"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "franchise_invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"institution_id" uuid NOT NULL,
	"invoice_no" text NOT NULL,
	"period" text NOT NULL,
	"collected_minor" bigint NOT NULL,
	"active_students" integer NOT NULL,
	"royalty_bps" integer NOT NULL,
	"per_student_minor" integer NOT NULL,
	"royalty_minor" bigint NOT NULL,
	"student_fee_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"due_on" date NOT NULL,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "franchise_invoices_no" UNIQUE("organization_id","invoice_no"),
	CONSTRAINT "franchise_invoices_period" CHECK ("franchise_invoices"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "franchise_invoices_nonneg" CHECK ("franchise_invoices"."total_minor" >= 0 and "franchise_invoices"."collected_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "franchise_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"received_on" date NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"idempotency_key" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "franchise_payments_key" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "franchise_payments_positive" CHECK ("franchise_payments"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "institute_policies" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"source_item_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_settings" (
	"organization_id" uuid PRIMARY KEY DEFAULT current_org_id() NOT NULL,
	"defaults" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_shared_copies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"item_id" uuid NOT NULL,
	"institution_id" uuid NOT NULL,
	"local_ref" text,
	"copied_by" uuid NOT NULL,
	"copied_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_shared_copies_once" UNIQUE("item_id","institution_id")
);
--> statement-breakpoint
CREATE TABLE "org_shared_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "org_shared_items_kind" CHECK ("org_shared_items"."kind" in ('letter_template', 'message_template', 'policy', 'course'))
);
--> statement-breakpoint
CREATE TABLE "report_runs" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"schedule_id" uuid,
	"report_key" text NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"file_name" text,
	"content_type" text,
	"content" "bytea",
	"size_bytes" integer,
	"row_count" integer,
	"error" text,
	"recipients" uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_runs_status" CHECK ("report_runs"."status" in ('done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "report_schedules" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"report_key" text NOT NULL,
	"title" text NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"period" text DEFAULT 'last_30_days' NOT NULL,
	"frequency" text NOT NULL,
	"weekday" smallint,
	"day_of_month" smallint,
	"hour" smallint DEFAULT 7 NOT NULL,
	"format" text DEFAULT 'xlsx' NOT NULL,
	"recipients" uuid[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_schedules_frequency" CHECK ("report_schedules"."frequency" in ('daily', 'weekly', 'monthly')),
	CONSTRAINT "report_schedules_format" CHECK ("report_schedules"."format" in ('csv', 'xlsx', 'pdf')),
	CONSTRAINT "report_schedules_period" CHECK ("report_schedules"."period" in ('yesterday', 'last_7_days', 'last_30_days', 'this_month', 'last_month')),
	CONSTRAINT "report_schedules_hour" CHECK ("report_schedules"."hour" between 0 and 23),
	CONSTRAINT "report_schedules_when" CHECK (("report_schedules"."frequency" = 'weekly') = ("report_schedules"."weekday" is not null)
        and ("report_schedules"."frequency" = 'monthly') = ("report_schedules"."day_of_month" is not null)
        and ("report_schedules"."weekday" is null or "report_schedules"."weekday" between 1 and 7)
        and ("report_schedules"."day_of_month" is null or "report_schedules"."day_of_month" between 1 and 28)),
	CONSTRAINT "report_schedules_recipients" CHECK (cardinality("report_schedules"."recipients") between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "franchise_adjustments" ADD CONSTRAINT "franchise_adjustments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_adjustments" ADD CONSTRAINT "franchise_adjustments_invoice_id_franchise_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."franchise_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_agreements" ADD CONSTRAINT "franchise_agreements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_agreements" ADD CONSTRAINT "franchise_agreements_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_invoices" ADD CONSTRAINT "franchise_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_invoices" ADD CONSTRAINT "franchise_invoices_agreement_id_franchise_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."franchise_agreements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_invoices" ADD CONSTRAINT "franchise_invoices_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_payments" ADD CONSTRAINT "franchise_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "franchise_payments" ADD CONSTRAINT "franchise_payments_invoice_id_franchise_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."franchise_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institute_policies" ADD CONSTRAINT "institute_policies_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_shared_copies" ADD CONSTRAINT "org_shared_copies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_shared_copies" ADD CONSTRAINT "org_shared_copies_item_id_org_shared_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."org_shared_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_shared_copies" ADD CONSTRAINT "org_shared_copies_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_shared_items" ADD CONSTRAINT "org_shared_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_runs" ADD CONSTRAINT "report_runs_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "franchise_agreements_one_active" ON "franchise_agreements" USING btree ("institution_id") WHERE "franchise_agreements"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "franchise_invoices_period_once" ON "franchise_invoices" USING btree ("agreement_id","period") WHERE "franchise_invoices"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "institute_policies_idx" ON "institute_policies" USING btree ("institution_id","created_at");--> statement-breakpoint
CREATE INDEX "org_shared_items_org_idx" ON "org_shared_items" USING btree ("organization_id","kind");--> statement-breakpoint
CREATE INDEX "report_runs_schedule_idx" ON "report_runs" USING btree ("institution_id","schedule_id","created_at");--> statement-breakpoint
CREATE INDEX "report_schedules_due_idx" ON "report_schedules" USING btree ("active","next_run_at");--> statement-breakpoint

-- ===== os-s10: head office, reports hub ================================================
-- Is the caller (app.user_id, set by the API from the verified session) a Super Admin of the
-- organization of the tenant this transaction runs in? Used by the policies below.
CREATE FUNCTION org_is_super_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM organization_admins
    WHERE organization_id = current_org_id()
      AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION org_is_super_admin() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION org_is_super_admin() TO app_runtime;
--> statement-breakpoint

-- Organization-level tables: only a Super Admin of the same organization reads or writes them.
DO $do$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_shared_items', 'org_shared_copies', 'org_settings',
    'franchise_agreements', 'franchise_invoices', 'franchise_adjustments', 'franchise_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY org_super_admin ON %I TO app_runtime
      USING (organization_id = current_org_id() AND org_is_super_admin())
      WITH CHECK (organization_id = current_org_id() AND org_is_super_admin())$p$, t);
    EXECUTE format('CREATE POLICY platform_all ON %I TO app_platform USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$do$;
--> statement-breakpoint

-- Franchise money history is append-only; an invoice never changes once issued, it can only be
-- voided (and not after a payment).
REVOKE UPDATE, DELETE ON franchise_payments FROM app_runtime, app_platform;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON franchise_adjustments FROM app_runtime, app_platform;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON franchise_invoices FROM app_runtime;
--> statement-breakpoint
GRANT UPDATE (voided_at, voided_by, void_reason) ON franchise_invoices TO app_runtime;
--> statement-breakpoint
REVOKE DELETE ON org_shared_copies FROM app_runtime;
--> statement-breakpoint
REVOKE DELETE ON org_shared_items FROM app_runtime;
--> statement-breakpoint
REVOKE DELETE ON franchise_agreements FROM app_runtime;
--> statement-breakpoint

-- A payment cannot exceed what the invoice still owes, nor go on a voided invoice, even with two
-- payments at once: the invoice row is locked first.
CREATE FUNCTION franchise_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_inv franchise_invoices%ROWTYPE;
  v_adj bigint;
  v_paid bigint;
BEGIN
  SELECT * INTO v_inv FROM franchise_invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice not found' USING ERRCODE = '23503';
  END IF;
  IF v_inv.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'invoice voided' USING ERRCODE = 'EDU21';
  END IF;
  SELECT coalesce(sum(amount_minor), 0) INTO v_adj FROM franchise_adjustments WHERE invoice_id = NEW.invoice_id;
  SELECT coalesce(sum(amount_minor), 0) INTO v_paid FROM franchise_payments WHERE invoice_id = NEW.invoice_id;
  IF NEW.amount_minor > v_inv.total_minor + v_adj - v_paid THEN
    RAISE EXCEPTION 'payment is more than the invoice owes' USING ERRCODE = 'EDU22';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER franchise_payments_guard BEFORE INSERT ON franchise_payments
  FOR EACH ROW EXECUTE FUNCTION franchise_payment_guard();
--> statement-breakpoint

-- An adjustment may not push the amount owed below zero or below what was already paid.
CREATE FUNCTION franchise_adjustment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_inv franchise_invoices%ROWTYPE;
  v_adj bigint;
  v_paid bigint;
BEGIN
  SELECT * INTO v_inv FROM franchise_invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice not found' USING ERRCODE = '23503';
  END IF;
  IF v_inv.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'invoice voided' USING ERRCODE = 'EDU21';
  END IF;
  SELECT coalesce(sum(amount_minor), 0) INTO v_adj FROM franchise_adjustments WHERE invoice_id = NEW.invoice_id;
  SELECT coalesce(sum(amount_minor), 0) INTO v_paid FROM franchise_payments WHERE invoice_id = NEW.invoice_id;
  IF v_inv.total_minor + v_adj + NEW.amount_minor < v_paid THEN
    RAISE EXCEPTION 'adjustment would owe less than was paid' USING ERRCODE = 'EDU22';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER franchise_adjustments_guard BEFORE INSERT ON franchise_adjustments
  FOR EACH ROW EXECUTE FUNCTION franchise_adjustment_guard();
--> statement-breakpoint

-- Voiding: once, and never when money was received.
CREATE FUNCTION franchise_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'invoice voided' USING ERRCODE = 'EDU21';
  END IF;
  IF NEW.voided_at IS NOT NULL AND EXISTS (SELECT 1 FROM franchise_payments WHERE invoice_id = OLD.id) THEN
    RAISE EXCEPTION 'invoice has payments' USING ERRCODE = 'EDU23';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER franchise_invoices_guard BEFORE UPDATE ON franchise_invoices
  FOR EACH ROW EXECUTE FUNCTION franchise_invoice_guard();
--> statement-breakpoint

-- Institute tables.
SELECT enable_tenant_rls('institute_policies'::regclass);
--> statement-breakpoint
REVOKE UPDATE ON institute_policies FROM app_runtime;
--> statement-breakpoint
SELECT enable_tenant_rls('report_schedules'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('report_schedules'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('report_runs'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('report_runs'::regclass, false);
--> statement-breakpoint
REVOKE UPDATE ON report_runs FROM app_runtime;
--> statement-breakpoint

-- ---- Organization aggregates -------------------------------------------------------------
-- Each function first checks the caller is a Super Admin of THAT organization (the one the tenant
-- belongs to), then visits every institute of it with the tenant switched (as org_headcount, 0041:
-- FORCE row-level security still binds the owner) and returns AGGREGATES PER CAMPUS, never rows.
-- The caller's tenant and level are put back before returning.
CREATE FUNCTION org_assert_admin(p_org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF p_org IS NULL OR v_actor IS NULL OR p_org IS DISTINCT FROM current_org_id()
     OR NOT EXISTS (SELECT 1 FROM organization_admins WHERE organization_id = p_org AND user_id = v_actor) THEN
    RAISE EXCEPTION 'not a super admin' USING ERRCODE = 'EDU03';
  END IF;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION org_assert_admin(uuid) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION org_enrollment_summary(p_org uuid)
RETURNS TABLE (o_institution_id uuid, o_institution text, o_campus_id uuid, o_campus text,
  o_students bigint, o_pending bigint, o_alumni bigint, o_male bigint, o_female bigint,
  o_classes bigint, o_capacity bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
  i record;
BEGIN
  PERFORM org_assert_admin(p_org);
  FOR i IN SELECT id, legal_name FROM institutions WHERE organization_id = p_org ORDER BY created_at, id LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    RETURN QUERY
    SELECT i.id, i.legal_name, c.id, c.name || CASE WHEN c.status = 'archived' THEN ' (archived)' ELSE '' END,
      (SELECT count(*) FROM students s JOIN memberships m ON m.institution_id = s.institution_id AND m.user_id = s.user_id
         WHERE s.institution_id = i.id AND s.campus_id = c.id AND m.status = 'active' AND s.archived_at IS NULL),
      (SELECT count(*) FROM students s JOIN memberships m ON m.institution_id = s.institution_id AND m.user_id = s.user_id
         WHERE s.institution_id = i.id AND s.campus_id = c.id AND m.status = 'pending_payment'),
      (SELECT count(*) FROM students s JOIN memberships m ON m.institution_id = s.institution_id AND m.user_id = s.user_id
         WHERE s.institution_id = i.id AND s.campus_id = c.id AND m.status = 'alumni'),
      (SELECT count(*) FROM students s JOIN memberships m ON m.institution_id = s.institution_id AND m.user_id = s.user_id
         WHERE s.institution_id = i.id AND s.campus_id = c.id AND m.status = 'active' AND s.archived_at IS NULL AND s.gender = 'male'),
      (SELECT count(*) FROM students s JOIN memberships m ON m.institution_id = s.institution_id AND m.user_id = s.user_id
         WHERE s.institution_id = i.id AND s.campus_id = c.id AND m.status = 'active' AND s.archived_at IS NULL AND s.gender = 'female'),
      (SELECT count(*) FROM classes cl LEFT JOIN academic_sessions se ON se.institution_id = cl.institution_id AND se.id = cl.session_id
         WHERE cl.institution_id = i.id AND cl.campus_id = c.id AND (cl.session_id IS NULL OR se.is_current)),
      (SELECT coalesce(sum(cl.capacity), 0) FROM classes cl LEFT JOIN academic_sessions se ON se.institution_id = cl.institution_id AND se.id = cl.session_id
         WHERE cl.institution_id = i.id AND cl.campus_id = c.id AND (cl.session_id IS NULL OR se.is_current))::bigint
    FROM campuses c WHERE c.institution_id = i.id ORDER BY c.created_at, c.id;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
END
$fn$;
--> statement-breakpoint

CREATE FUNCTION org_attendance_summary(p_org uuid, p_from date, p_to date)
RETURNS TABLE (o_institution_id uuid, o_institution text, o_campus_id uuid, o_campus text,
  o_present bigint, o_late bigint, o_absent bigint, o_leave bigint, o_days bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
  i record;
BEGIN
  PERFORM org_assert_admin(p_org);
  FOR i IN SELECT id, legal_name FROM institutions WHERE organization_id = p_org ORDER BY created_at, id LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    RETURN QUERY
    SELECT i.id, i.legal_name, c.id, c.name || CASE WHEN c.status = 'archived' THEN ' (archived)' ELSE '' END,
      coalesce(a.present, 0), coalesce(a.late, 0), coalesce(a.absent, 0), coalesce(a.leave, 0), coalesce(a.days, 0)
    FROM campuses c
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE ca.status = 'present') AS present, count(*) FILTER (WHERE ca.status = 'late') AS late,
        count(*) FILTER (WHERE ca.status = 'absent') AS absent, count(*) FILTER (WHERE ca.status = 'leave') AS leave,
        count(DISTINCT ca.on_date) AS days
      FROM class_attendance ca
      WHERE ca.institution_id = i.id AND ca.campus_id = c.id AND ca.on_date BETWEEN p_from AND p_to) a ON true
    WHERE c.institution_id = i.id ORDER BY c.created_at, c.id;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
END
$fn$;
--> statement-breakpoint

CREATE FUNCTION org_fee_summary(p_org uuid, p_from date, p_to date)
RETURNS TABLE (o_institution_id uuid, o_institution text, o_campus_id uuid, o_campus text,
  o_vouchers bigint, o_billed_minor bigint, o_collected_minor bigint, o_outstanding_minor bigint,
  o_overdue_minor bigint, o_students_owing bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
  i record;
BEGIN
  PERFORM org_assert_admin(p_org);
  FOR i IN SELECT id, legal_name FROM institutions WHERE organization_id = p_org ORDER BY created_at, id LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    RETURN QUERY
    SELECT i.id, i.legal_name, c.id, c.name || CASE WHEN c.status = 'archived' THEN ' (archived)' ELSE '' END,
      coalesce(v.vouchers, 0), coalesce(v.billed, 0), coalesce(p.collected, 0),
      coalesce(v.outstanding, 0), coalesce(v.overdue, 0), coalesce(v.owing, 0)
    FROM campuses c
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE b.due_on BETWEEN p_from AND p_to) AS vouchers,
        coalesce(sum(b.net_minor) FILTER (WHERE b.due_on BETWEEN p_from AND p_to), 0)::bigint AS billed,
        coalesce(sum(b.balance_minor) FILTER (WHERE b.balance_minor > 0 AND b.due_on <= p_to), 0)::bigint AS outstanding,
        coalesce(sum(b.balance_minor) FILTER (WHERE b.balance_minor > 0 AND b.due_on < p_to), 0)::bigint AS overdue,
        count(DISTINCT b.student_user_id) FILTER (WHERE b.balance_minor > 0 AND b.due_on <= p_to) AS owing
      FROM fee_voucher_balances b JOIN fee_vouchers fv ON fv.id = b.id
      WHERE b.institution_id = i.id AND fv.campus_id = c.id) v ON true
    LEFT JOIN LATERAL (
      SELECT sum(fp.amount_minor)::bigint AS collected FROM fee_payments fp
      WHERE fp.institution_id = i.id AND fp.campus_id = c.id AND fp.received_on BETWEEN p_from AND p_to) p ON true
    WHERE c.institution_id = i.id ORDER BY c.created_at, c.id;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
END
$fn$;
--> statement-breakpoint

-- Staff are people with a role other than student / guardian, counted where their role applies
-- (an institute-wide role is one row with no campus). Super Admins are head office, not counted.
CREATE FUNCTION org_staff_summary(p_org uuid, p_from date, p_to date)
RETURNS TABLE (o_institution_id uuid, o_institution text, o_campus_id uuid, o_campus text,
  o_staff bigint, o_teachers bigint, o_present bigint, o_late bigint, o_absent bigint, o_leave bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
  i record;
BEGIN
  PERFORM org_assert_admin(p_org);
  FOR i IN SELECT id, legal_name FROM institutions WHERE organization_id = p_org ORDER BY created_at, id LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    RETURN QUERY
    WITH staff AS (
      SELECT DISTINCT m.user_id, mr.campus_id, r.key
      FROM memberships m
      JOIN membership_roles mr ON mr.membership_id = m.id AND mr.institution_id = m.institution_id
      JOIN roles r ON r.id = mr.role_id AND r.institution_id = m.institution_id
      WHERE m.institution_id = i.id AND m.status = 'active' AND r.key NOT IN ('student', 'guardian')
        AND NOT EXISTS (SELECT 1 FROM organization_admins oa WHERE oa.organization_id = p_org AND oa.user_id = m.user_id)),
    att AS (
      SELECT sa.campus_id, count(*) FILTER (WHERE sa.status = 'present') AS present,
        count(*) FILTER (WHERE sa.status = 'late') AS late, count(*) FILTER (WHERE sa.status = 'absent') AS absent,
        count(*) FILTER (WHERE sa.status = 'leave') AS leave
      FROM staff_attendance sa WHERE sa.institution_id = i.id AND sa.on_date BETWEEN p_from AND p_to GROUP BY sa.campus_id)
    SELECT i.id, i.legal_name, c.id, c.name || CASE WHEN c.status = 'archived' THEN ' (archived)' ELSE '' END,
      (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.campus_id = c.id),
      (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.campus_id = c.id AND s.key = 'teacher'),
      coalesce(a.present, 0), coalesce(a.late, 0), coalesce(a.absent, 0), coalesce(a.leave, 0)
    FROM campuses c LEFT JOIN att a ON a.campus_id = c.id
    WHERE c.institution_id = i.id
    UNION ALL
    SELECT i.id, i.legal_name, NULL::uuid, 'Institute-wide roles',
      (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.campus_id IS NULL),
      (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.campus_id IS NULL AND s.key = 'teacher'),
      0::bigint, 0::bigint, 0::bigint, 0::bigint
    WHERE EXISTS (SELECT 1 FROM staff s WHERE s.campus_id IS NULL);
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
END
$fn$;
--> statement-breakpoint

-- Published exams whose publication fell in the range (Asia/Karachi date). Raw sums, so the API
-- works out percentages once, from totals.
CREATE FUNCTION org_results_summary(p_org uuid, p_from date, p_to date)
RETURNS TABLE (o_institution_id uuid, o_institution text, o_campus_id uuid, o_campus text,
  o_exams bigint, o_students bigint, o_entries bigint, o_marks numeric, o_max_marks bigint, o_passed bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
  i record;
BEGIN
  PERFORM org_assert_admin(p_org);
  FOR i IN SELECT id, legal_name FROM institutions WHERE organization_id = p_org ORDER BY created_at, id LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    RETURN QUERY
    SELECT i.id, i.legal_name, c.id, c.name || CASE WHEN c.status = 'archived' THEN ' (archived)' ELSE '' END,
      coalesce(r.exams, 0), coalesce(r.students, 0), coalesce(r.entries, 0),
      coalesce(r.marks, 0), coalesce(r.max_marks, 0), coalesce(r.passed, 0)
    FROM campuses c
    LEFT JOIN LATERAL (
      SELECT count(DISTINCT e.id) AS exams, count(DISTINCT em.student_user_id) AS students, count(*) AS entries,
        sum(em.marks) AS marks, sum(ep.max_marks)::bigint AS max_marks,
        count(*) FILTER (WHERE em.marks >= ep.pass_marks) AS passed
      FROM exams e
      JOIN exam_marks em ON em.institution_id = e.institution_id AND em.exam_id = e.id
      JOIN exam_papers ep ON ep.institution_id = e.institution_id AND ep.exam_id = em.exam_id AND ep.subject_id = em.subject_id
      WHERE e.institution_id = i.id AND e.campus_id = c.id AND e.status = 'published'
        AND (e.published_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
        AND NOT em.absent AND em.marks IS NOT NULL) r ON true
    WHERE c.institution_id = i.id ORDER BY c.created_at, c.id;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
END
$fn$;
--> statement-breakpoint

-- What a franchise invoice is computed from: fees one institute collected in a range, and its
-- students (enrolled by the end of the range and not archived before it).
CREATE FUNCTION org_franchise_basis(p_org uuid, p_institution uuid, p_from date, p_to date)
RETURNS TABLE (o_collected bigint, o_students bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
BEGIN
  PERFORM org_assert_admin(p_org);
  IF NOT EXISTS (SELECT 1 FROM institutions WHERE id = p_institution AND organization_id = p_org) THEN
    RAISE EXCEPTION 'not in this organization' USING ERRCODE = 'EDU03';
  END IF;
  PERFORM set_config('app.tenant_id', p_institution::text, true);
  PERFORM set_config('app.org_level', 'on', true);
  RETURN QUERY
  SELECT (SELECT coalesce(sum(fp.amount_minor), 0)::bigint FROM fee_payments fp
            WHERE fp.institution_id = p_institution AND fp.received_on BETWEEN p_from AND p_to),
         (SELECT count(*) FROM students s JOIN memberships m ON m.institution_id = s.institution_id AND m.user_id = s.user_id
            WHERE s.institution_id = p_institution AND m.status IN ('active', 'alumni')
              AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date <= p_to
              AND (s.archived_at IS NULL OR (s.archived_at AT TIME ZONE 'Asia/Karachi')::date > p_to));
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
END
$fn$;
--> statement-breakpoint

DO $do$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['org_enrollment_summary(uuid)', 'org_attendance_summary(uuid, date, date)',
    'org_fee_summary(uuid, date, date)', 'org_staff_summary(uuid, date, date)',
    'org_results_summary(uuid, date, date)', 'org_franchise_basis(uuid, uuid, date, date)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO app_runtime', f);
  END LOOP;
END
$do$;
--> statement-breakpoint

-- The scheduler asks which institutes have a report due, then works inside each tenant.
CREATE FUNCTION report_schedules_due()
RETURNS TABLE (o_institution_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_level text := current_setting('app.org_level', true);
  i record;
  l_ids uuid[] := '{}';
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    IF EXISTS (SELECT 1 FROM report_schedules WHERE institution_id = i.id AND active AND next_run_at <= now()) THEN
      l_ids := l_ids || i.id;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_level, ''), true);
  RETURN QUERY SELECT unnest(l_ids) LIMIT 100;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION report_schedules_due() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION report_schedules_due() TO app_runtime;
--> statement-breakpoint

-- Plan features (D1: Enterprise) and the new permission, for the Owner of every institute (the
-- Super Admins hold it). roles forces row-level security, so the tenant is set per institution.
UPDATE plans SET features = array_append(features, 'org_reports')
  WHERE key = 'enterprise' AND NOT ('org_reports' = ANY (features));
--> statement-breakpoint
UPDATE plans SET features = array_append(features, 'franchise')
  WHERE key = 'enterprise' AND NOT ('franchise' = ANY (features));
--> statement-breakpoint
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'org:reports' FROM roles
      WHERE institution_id = i.id AND key = 'owner'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
