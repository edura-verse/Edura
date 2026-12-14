CREATE TABLE "appraisal_criteria" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"weight_bps" integer NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "appraisal_criteria_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "appraisal_criteria_weight" CHECK ("appraisal_criteria"."weight_bps" between 1 and 10000)
);
--> statement-breakpoint
CREATE TABLE "appraisal_cycles" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "appraisal_cycles_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "appraisal_cycles_status" CHECK ("appraisal_cycles"."status" in ('draft', 'open', 'closed')),
	CONSTRAINT "appraisal_cycles_period" CHECK ("appraisal_cycles"."period_end" >= "appraisal_cycles"."period_start")
);
--> statement-breakpoint
CREATE TABLE "appraisal_ratings" (
	"institution_id" uuid NOT NULL,
	"appraisal_id" uuid NOT NULL,
	"criterion_id" uuid NOT NULL,
	"party" text NOT NULL,
	"rating" smallint NOT NULL,
	"comment" text,
	"evidence_url" text,
	CONSTRAINT "appraisal_ratings_appraisal_id_criterion_id_party_pk" PRIMARY KEY("appraisal_id","criterion_id","party"),
	CONSTRAINT "appraisal_ratings_party" CHECK ("appraisal_ratings"."party" in ('self', 'reviewer')),
	CONSTRAINT "appraisal_ratings_rating" CHECK ("appraisal_ratings"."rating" between 1 and 5),
	CONSTRAINT "appraisal_ratings_evidence" CHECK ("appraisal_ratings"."evidence_url" is null or "appraisal_ratings"."evidence_url" ~* '^https?://')
);
--> statement-breakpoint
CREATE TABLE "appraisals" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"reviewer_user_id" uuid,
	"status" text DEFAULT 'self_pending' NOT NULL,
	"self_comment" text,
	"reviewer_comment" text,
	"self_submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"final_score_bps" integer,
	"locked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appraisals_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "appraisals_cycle_staff" UNIQUE("cycle_id","staff_user_id"),
	CONSTRAINT "appraisals_status" CHECK ("appraisals"."status" in ('self_pending', 'review_pending', 'completed')),
	CONSTRAINT "appraisals_score" CHECK ("appraisals"."final_score_bps" is null or "appraisals"."final_score_bps" between 0 and 10000)
);
--> statement-breakpoint
CREATE TABLE "hr_clearance_items" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"detail" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "hr_clearance_items_key" UNIQUE("institution_id","user_id","key"),
	CONSTRAINT "hr_clearance_items_kind" CHECK ("hr_clearance_items"."kind" in ('auto', 'manual')),
	CONSTRAINT "hr_clearance_items_status" CHECK ("hr_clearance_items"."status" in ('pending', 'cleared', 'waived'))
);
--> statement-breakpoint
CREATE TABLE "hr_designation_history" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"designation" text,
	"department" text,
	"effective_from" date NOT NULL,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_documents" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"title" text NOT NULL,
	"file_id" uuid NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "hr_documents_type" CHECK ("hr_documents"."doc_type" in ('cnic', 'degree', 'contract', 'other'))
);
--> statement-breakpoint
CREATE TABLE "hr_emergency_contacts" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"relationship" text NOT NULL,
	"phone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_employment" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"contract_type" text,
	"contract_start" date,
	"contract_end" date,
	"probation_end" date,
	"status" text DEFAULT 'active' NOT NULL,
	"reporting_manager_user_id" uuid,
	"exit_kind" text,
	"exit_reason" text,
	"notice_given_on" date,
	"last_working_day" date,
	"exited_on" date,
	"final_settlement" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_employment_institution_id_user_id_pk" PRIMARY KEY("institution_id","user_id"),
	CONSTRAINT "hr_employment_status" CHECK ("hr_employment"."status" in ('active', 'probation', 'notice', 'exited')),
	CONSTRAINT "hr_employment_contract_type" CHECK ("hr_employment"."contract_type" is null or "hr_employment"."contract_type" in ('permanent', 'fixed_term', 'part_time', 'visiting')),
	CONSTRAINT "hr_employment_exit_kind" CHECK ("hr_employment"."exit_kind" is null or "hr_employment"."exit_kind" in ('resignation', 'termination', 'retirement', 'end_of_contract')),
	CONSTRAINT "hr_employment_exit_state" CHECK (("hr_employment"."status" in ('notice', 'exited')) = ("hr_employment"."exit_kind" is not null)),
	CONSTRAINT "hr_employment_contract_dates" CHECK ("hr_employment"."contract_end" is null or "hr_employment"."contract_start" is null or "hr_employment"."contract_end" >= "hr_employment"."contract_start"),
	CONSTRAINT "hr_employment_exited_on" CHECK (("hr_employment"."status" = 'exited') = ("hr_employment"."exited_on" is not null))
);
--> statement-breakpoint
CREATE TABLE "leave_applications" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"half_day" boolean DEFAULT false NOT NULL,
	"days" numeric(5, 1) NOT NULL,
	"reason" text,
	"document_file_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"cancelled_at" timestamp with time zone,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_applications_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "leave_applications_idem" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "leave_applications_status" CHECK ("leave_applications"."status" in ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "leave_applications_dates" CHECK ("leave_applications"."to_date" >= "leave_applications"."from_date"),
	CONSTRAINT "leave_applications_one_year" CHECK (extract(year from "leave_applications"."from_date") = extract(year from "leave_applications"."to_date")),
	CONSTRAINT "leave_applications_half" CHECK (not "leave_applications"."half_day" or "leave_applications"."from_date" = "leave_applications"."to_date"),
	CONSTRAINT "leave_applications_days" CHECK ("leave_applications"."days" > 0 and "leave_applications"."days" * 2 = floor("leave_applications"."days" * 2))
);
--> statement-breakpoint
CREATE TABLE "leave_days" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"fraction" numeric(2, 1) DEFAULT '1.0' NOT NULL,
	CONSTRAINT "leave_days_application_id_on_date_pk" PRIMARY KEY("application_id","on_date"),
	CONSTRAINT "leave_days_user_date" UNIQUE("institution_id","user_id","on_date"),
	CONSTRAINT "leave_days_fraction" CHECK ("leave_days"."fraction" in (0.5, 1.0))
);
--> statement-breakpoint
CREATE TABLE "leave_ledger" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"kind" text NOT NULL,
	"days" numeric(5, 1) NOT NULL,
	"application_id" uuid,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_ledger_kind" CHECK ("leave_ledger"."kind" in ('accrual', 'carry_forward', 'used', 'returned', 'adjustment')),
	CONSTRAINT "leave_ledger_sign" CHECK (("leave_ledger"."kind" in ('accrual', 'carry_forward', 'returned') and "leave_ledger"."days" >= 0) or ("leave_ledger"."kind" = 'used' and "leave_ledger"."days" <= 0) or "leave_ledger"."kind" = 'adjustment'),
	CONSTRAINT "leave_ledger_half" CHECK ("leave_ledger"."days" * 2 = floor("leave_ledger"."days" * 2))
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"paid" boolean DEFAULT true NOT NULL,
	"annual_days" numeric(5, 1),
	"carry_forward_max" numeric(5, 1) DEFAULT '0' NOT NULL,
	"half_day_allowed" boolean DEFAULT true NOT NULL,
	"document_after_days" integer,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_types_key" UNIQUE("institution_id","key"),
	CONSTRAINT "leave_types_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "leave_types_days" CHECK (("leave_types"."annual_days" is null or ("leave_types"."annual_days" >= 0 and "leave_types"."annual_days" * 2 = floor("leave_types"."annual_days" * 2)))
        and "leave_types"."carry_forward_max" >= 0 and "leave_types"."carry_forward_max" * 2 = floor("leave_types"."carry_forward_max" * 2)),
	CONSTRAINT "leave_types_doc" CHECK ("leave_types"."document_after_days" is null or "leave_types"."document_after_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "appraisal_criteria" ADD CONSTRAINT "appraisal_criteria_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisal_criteria" ADD CONSTRAINT "appraisal_criteria_institution_id_cycle_id_appraisal_cycles_institution_id_id_fk" FOREIGN KEY ("institution_id","cycle_id") REFERENCES "public"."appraisal_cycles"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisal_cycles" ADD CONSTRAINT "appraisal_cycles_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisal_ratings" ADD CONSTRAINT "appraisal_ratings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisal_ratings" ADD CONSTRAINT "appraisal_ratings_institution_id_appraisal_id_appraisals_institution_id_id_fk" FOREIGN KEY ("institution_id","appraisal_id") REFERENCES "public"."appraisals"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisal_ratings" ADD CONSTRAINT "appraisal_ratings_institution_id_criterion_id_appraisal_criteria_institution_id_id_fk" FOREIGN KEY ("institution_id","criterion_id") REFERENCES "public"."appraisal_criteria"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisals" ADD CONSTRAINT "appraisals_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisals" ADD CONSTRAINT "appraisals_institution_id_cycle_id_appraisal_cycles_institution_id_id_fk" FOREIGN KEY ("institution_id","cycle_id") REFERENCES "public"."appraisal_cycles"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisals" ADD CONSTRAINT "appraisals_institution_id_staff_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","staff_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisals" ADD CONSTRAINT "appraisals_institution_id_reviewer_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","reviewer_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_clearance_items" ADD CONSTRAINT "hr_clearance_items_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_clearance_items" ADD CONSTRAINT "hr_clearance_items_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_designation_history" ADD CONSTRAINT "hr_designation_history_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_designation_history" ADD CONSTRAINT "hr_designation_history_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_institution_id_uploaded_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","uploaded_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_institution_id_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_emergency_contacts" ADD CONSTRAINT "hr_emergency_contacts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_emergency_contacts" ADD CONSTRAINT "hr_emergency_contacts_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employment" ADD CONSTRAINT "hr_employment_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employment" ADD CONSTRAINT "hr_employment_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employment" ADD CONSTRAINT "hr_employment_institution_id_reporting_manager_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","reporting_manager_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_applications" ADD CONSTRAINT "leave_applications_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_applications" ADD CONSTRAINT "leave_applications_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_applications" ADD CONSTRAINT "leave_applications_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_applications" ADD CONSTRAINT "leave_applications_institution_id_decided_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","decided_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_applications" ADD CONSTRAINT "leave_applications_institution_id_leave_type_id_leave_types_institution_id_id_fk" FOREIGN KEY ("institution_id","leave_type_id") REFERENCES "public"."leave_types"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_applications" ADD CONSTRAINT "leave_applications_institution_id_document_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","document_file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_institution_id_application_id_leave_applications_institution_id_id_fk" FOREIGN KEY ("institution_id","application_id") REFERENCES "public"."leave_applications"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_institution_id_leave_type_id_leave_types_institution_id_id_fk" FOREIGN KEY ("institution_id","leave_type_id") REFERENCES "public"."leave_types"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appraisals_staff" ON "appraisals" USING btree ("institution_id","staff_user_id");--> statement-breakpoint
CREATE INDEX "hr_designation_history_user" ON "hr_designation_history" USING btree ("institution_id","user_id");--> statement-breakpoint
CREATE INDEX "hr_documents_user" ON "hr_documents" USING btree ("institution_id","user_id");--> statement-breakpoint
CREATE INDEX "hr_emergency_contacts_user" ON "hr_emergency_contacts" USING btree ("institution_id","user_id");--> statement-breakpoint
CREATE INDEX "leave_applications_user" ON "leave_applications" USING btree ("institution_id","user_id","from_date");--> statement-breakpoint
CREATE INDEX "leave_applications_status" ON "leave_applications" USING btree ("institution_id","status","from_date");--> statement-breakpoint
CREATE INDEX "leave_days_user" ON "leave_days" USING btree ("institution_id","user_id","on_date");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_ledger_accrual_once" ON "leave_ledger" USING btree ("institution_id","user_id","leave_type_id","year") WHERE "leave_ledger"."kind" = 'accrual';--> statement-breakpoint
CREATE UNIQUE INDEX "leave_ledger_carry_once" ON "leave_ledger" USING btree ("institution_id","user_id","leave_type_id","year") WHERE "leave_ledger"."kind" = 'carry_forward';--> statement-breakpoint
CREATE INDEX "leave_ledger_user" ON "leave_ledger" USING btree ("institution_id","user_id","year");
--> statement-breakpoint

-- Stage 3 (HR): employment records, leave, appraisals (spec docs/superpowers/specs/2026-12-13-school-os-expansion-design.md, Stage 3).
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['hr_employment', 'hr_designation_history',
  'hr_emergency_contacts', 'hr_documents', 'hr_clearance_items', 'leave_types', 'leave_ledger',
  'leave_applications', 'leave_days', 'appraisal_cycles', 'appraisal_criteria', 'appraisals',
  'appraisal_ratings']) AS t;
--> statement-breakpoint
-- Leave belongs to a campus: a Campus Administrator sees and approves only their own campus's.
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['leave_applications', 'leave_days']) AS t;
--> statement-breakpoint
-- The leave ledger is a history: corrections are new rows, never edits (as the fee ledger).
REVOKE UPDATE, DELETE ON leave_ledger FROM app_runtime, app_platform;
--> statement-breakpoint
-- A closed cycle is immutable: its appraisals, their ratings and its criteria refuse every change.
CREATE FUNCTION hr_appraisals_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'APPRAISAL_LOCKED: this appraisal belongs to a closed cycle' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER hr_appraisals_guard BEFORE UPDATE OR DELETE ON appraisals
  FOR EACH ROW EXECUTE FUNCTION hr_appraisals_guard();
--> statement-breakpoint
CREATE FUNCTION hr_ratings_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_appraisal uuid := coalesce(NEW.appraisal_id, OLD.appraisal_id);
BEGIN
  IF EXISTS (SELECT 1 FROM appraisals a WHERE a.id = v_appraisal AND a.locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'APPRAISAL_LOCKED: this appraisal belongs to a closed cycle' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER hr_ratings_guard BEFORE INSERT OR UPDATE OR DELETE ON appraisal_ratings
  FOR EACH ROW EXECUTE FUNCTION hr_ratings_guard();
--> statement-breakpoint
CREATE FUNCTION hr_criteria_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_cycle uuid := coalesce(NEW.cycle_id, OLD.cycle_id);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM appraisal_cycles c WHERE c.id = v_cycle AND c.status = 'draft') THEN
    RAISE EXCEPTION 'APPRAISAL_CYCLE_STARTED: criteria change only while a cycle is a draft' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER hr_criteria_guard BEFORE INSERT OR UPDATE OR DELETE ON appraisal_criteria
  FOR EACH ROW EXECUTE FUNCTION hr_criteria_guard();
--> statement-breakpoint
-- HR is a plan feature on Standard and up (decision D1). Leave is on every plan and needs no key. plans is global.
UPDATE plans SET features = array_append(features, 'hr')
  WHERE key IN ('standard', 'enterprise') AND NOT ('hr' = ANY (features));
--> statement-breakpoint
-- New permissions for the roles that should have them (per organization: RLS is forced on roles).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles,
        unnest(ARRAY['hr:read', 'hr:manage', 'appraisals:manage', 'leave:approve']) AS p
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin', 'administrator')
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'leave:approve' FROM roles
      WHERE institution_id = i.id AND key = 'campus_admin'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;

--> statement-breakpoint
-- 'hr' is now a built-in role key (0044 rule): a custom role that already took it keeps everything
-- but gets a key of its own. FORCE RLS binds the migrator: set the tenant per institution.
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE roles SET key = key || '_custom_' || left(replace(id::text, '-', ''), 6)
      WHERE institution_id = i.id AND NOT is_system AND key = 'hr';
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
