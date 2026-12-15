CREATE TABLE "payroll_lines" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"run_id" uuid NOT NULL,
	"slip_id" uuid NOT NULL,
	"component_id" uuid,
	"loan_installment_id" uuid,
	"kind" text NOT NULL,
	"calc" text NOT NULL,
	"label" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"units" numeric(6, 1),
	"rate_minor" integer,
	"taxable" boolean DEFAULT false NOT NULL,
	"explanation" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "payroll_lines_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "payroll_lines_kind" CHECK ("payroll_lines"."kind" in ('earning', 'deduction')),
	CONSTRAINT "payroll_lines_amount" CHECK ("payroll_lines"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payroll_payments" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"run_id" uuid NOT NULL,
	"slip_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"recorded_by" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_payments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "payroll_payments_slip_key" UNIQUE("slip_id"),
	CONSTRAINT "payroll_payments_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "payroll_payments_amount" CHECK ("payroll_payments"."amount_minor" > 0),
	CONSTRAINT "payroll_payments_method" CHECK ("payroll_payments"."method" in ('cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other'))
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"kind" text DEFAULT 'regular' NOT NULL,
	"period" text NOT NULL,
	"adjusts_run_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"note" text,
	"idempotency_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"calculated_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"approval_request_id" uuid,
	"rejected_reason" text,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"locked_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"paid_by" uuid,
	"staff_count" integer DEFAULT 0 NOT NULL,
	"gross_minor" bigint DEFAULT 0 NOT NULL,
	"deductions_minor" bigint DEFAULT 0 NOT NULL,
	"net_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"ledger_entry_ids" uuid[] DEFAULT '{}' NOT NULL,
	"basis" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "payroll_runs_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "payroll_runs_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "payroll_runs_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "payroll_runs_kind" CHECK ("payroll_runs"."kind" in ('regular', 'adjustment')),
	CONSTRAINT "payroll_runs_status" CHECK ("payroll_runs"."status" in ('draft', 'submitted', 'approved', 'paid', 'discarded')),
	CONSTRAINT "payroll_runs_period" CHECK ("payroll_runs"."period" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "payroll_runs_adjusts" CHECK (("payroll_runs"."kind" = 'adjustment') = ("payroll_runs"."adjusts_run_id" is not null)),
	CONSTRAINT "payroll_runs_locked" CHECK (("payroll_runs"."status" in ('approved', 'paid')) = ("payroll_runs"."locked_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "payroll_settings" (
	"institution_id" uuid PRIMARY KEY NOT NULL,
	"day_divisor" smallint,
	"pay_day" smallint DEFAULT 1 NOT NULL,
	"show_paisa" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_slips" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"run_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"profile_id" uuid,
	"name" text NOT NULL,
	"employee_id" text,
	"designation" text,
	"department" text,
	"bank_name" text,
	"iban" text,
	"basic_minor" integer NOT NULL,
	"gross_minor" integer NOT NULL,
	"deductions_minor" integer NOT NULL,
	"net_minor" integer NOT NULL,
	"taxable_minor" integer DEFAULT 0 NOT NULL,
	"tax_minor" integer DEFAULT 0 NOT NULL,
	"warnings" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_slips_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "payroll_slips_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "payroll_slips_run_user_key" UNIQUE("run_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "salary_components" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"calc" text NOT NULL,
	"amount_minor" integer,
	"bps" integer,
	"grace_units" smallint DEFAULT 0 NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"position" smallint DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_components_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "salary_components_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "salary_components_name_key" UNIQUE("institution_id","name"),
	CONSTRAINT "salary_components_kind" CHECK ("salary_components"."kind" in ('earning', 'deduction')),
	CONSTRAINT "salary_components_calc" CHECK ("calc" in ('fixed', 'bps_basic', 'bps_gross', 'per_absent_day', 'per_late_mark', 'per_unpaid_leave_day', 'tax_table', 'loan_installment')),
	CONSTRAINT "salary_components_earning_calc" CHECK ("salary_components"."kind" = 'deduction' or "salary_components"."calc" in ('fixed', 'bps_basic')),
	CONSTRAINT "salary_components_amount" CHECK ("salary_components"."amount_minor" is null or "salary_components"."amount_minor" >= 0),
	CONSTRAINT "salary_components_bps" CHECK ("salary_components"."bps" is null or "salary_components"."bps" between 0 and 100000),
	CONSTRAINT "salary_components_grace" CHECK ("salary_components"."grace_units" between 0 and 31)
);
--> statement-breakpoint
CREATE TABLE "salary_structure_components" (
	"institution_id" uuid NOT NULL,
	"structure_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	CONSTRAINT "salary_structure_components_structure_id_component_id_pk" PRIMARY KEY("structure_id","component_id")
);
--> statement-breakpoint
CREATE TABLE "salary_structures" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_structures_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "salary_structures_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "salary_structures_name_key" UNIQUE("institution_id","name")
);
--> statement-breakpoint
CREATE TABLE "staff_loan_events" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"loan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"payload" jsonb NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "staff_loan_events_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "staff_loan_events_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "staff_loan_events_kind" CHECK ("staff_loan_events"."kind" in ('skip', 'settle')),
	CONSTRAINT "staff_loan_events_status" CHECK ("staff_loan_events"."status" in ('pending', 'applied', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "staff_loan_installments" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"loan_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"period" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"deducted_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_loan_installments_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "staff_loan_installments_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "staff_loan_installments_seq_key" UNIQUE("loan_id","seq"),
	CONSTRAINT "staff_loan_installments_status" CHECK ("staff_loan_installments"."status" in ('scheduled', 'deducted', 'skipped', 'settled')),
	CONSTRAINT "staff_loan_installments_amount" CHECK ("staff_loan_installments"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "staff_loans" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"principal_minor" integer NOT NULL,
	"installments" smallint NOT NULL,
	"start_period" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"reason" text,
	"idempotency_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_loans_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "staff_loans_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "staff_loans_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "staff_loans_kind" CHECK ("staff_loans"."kind" in ('loan', 'advance')),
	CONSTRAINT "staff_loans_status" CHECK ("staff_loans"."status" in ('active', 'settled', 'cancelled')),
	CONSTRAINT "staff_loans_principal" CHECK ("staff_loans"."principal_minor" > 0),
	CONSTRAINT "staff_loans_installments" CHECK ("staff_loans"."installments" between 1 and 120),
	CONSTRAINT "staff_loans_period" CHECK ("staff_loans"."start_period" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "staff_salary_profiles" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"structure_id" uuid,
	"basic_minor" integer NOT NULL,
	"overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"bank_name" text,
	"iban" text,
	"effective_from" date NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_salary_profiles_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "staff_salary_profiles_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "staff_salary_profiles_basic" CHECK ("staff_salary_profiles"."basic_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tax_slabs" (
	"institution_id" uuid NOT NULL,
	"tax_table_id" uuid NOT NULL,
	"from_minor" bigint NOT NULL,
	"fixed_minor" bigint DEFAULT 0 NOT NULL,
	"bps" integer NOT NULL,
	CONSTRAINT "tax_slabs_tax_table_id_from_minor_pk" PRIMARY KEY("tax_table_id","from_minor"),
	CONSTRAINT "tax_slabs_amounts" CHECK ("tax_slabs"."from_minor" >= 0 and "tax_slabs"."fixed_minor" >= 0),
	CONSTRAINT "tax_slabs_bps" CHECK ("tax_slabs"."bps" between 0 and 10000)
);
--> statement-breakpoint
CREATE TABLE "tax_tables" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"basis" text DEFAULT 'annual' NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_tables_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "tax_tables_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "tax_tables_basis" CHECK ("tax_tables"."basis" in ('annual', 'monthly')),
	CONSTRAINT "tax_tables_dates" CHECK ("tax_tables"."effective_to" is null or "tax_tables"."effective_to" >= "tax_tables"."effective_from")
);
--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_institution_id_run_id_payroll_runs_institution_id_id_fk" FOREIGN KEY ("institution_id","run_id") REFERENCES "public"."payroll_runs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_institution_id_slip_id_payroll_slips_institution_id_id_fk" FOREIGN KEY ("institution_id","slip_id") REFERENCES "public"."payroll_slips"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_institution_id_run_id_payroll_runs_institution_id_id_fk" FOREIGN KEY ("institution_id","run_id") REFERENCES "public"."payroll_runs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_institution_id_slip_id_payroll_slips_institution_id_id_fk" FOREIGN KEY ("institution_id","slip_id") REFERENCES "public"."payroll_slips"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_institution_id_recorded_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","recorded_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_institution_id_adjusts_run_id_payroll_runs_institution_id_id_fk" FOREIGN KEY ("institution_id","adjusts_run_id") REFERENCES "public"."payroll_runs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_institution_id_run_id_payroll_runs_institution_id_id_fk" FOREIGN KEY ("institution_id","run_id") REFERENCES "public"."payroll_runs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_structure_components" ADD CONSTRAINT "salary_structure_components_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_structure_components" ADD CONSTRAINT "salary_structure_components_institution_id_structure_id_salary_structures_institution_id_id_fk" FOREIGN KEY ("institution_id","structure_id") REFERENCES "public"."salary_structures"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_structure_components" ADD CONSTRAINT "salary_structure_components_institution_id_component_id_salary_components_institution_id_id_fk" FOREIGN KEY ("institution_id","component_id") REFERENCES "public"."salary_components"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_structures" ADD CONSTRAINT "salary_structures_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_events" ADD CONSTRAINT "staff_loan_events_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_events" ADD CONSTRAINT "staff_loan_events_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_events" ADD CONSTRAINT "staff_loan_events_institution_id_loan_id_staff_loans_institution_id_id_fk" FOREIGN KEY ("institution_id","loan_id") REFERENCES "public"."staff_loans"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_events" ADD CONSTRAINT "staff_loan_events_institution_id_requested_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","requested_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_installments" ADD CONSTRAINT "staff_loan_installments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_installments" ADD CONSTRAINT "staff_loan_installments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loan_installments" ADD CONSTRAINT "staff_loan_installments_institution_id_loan_id_staff_loans_institution_id_id_fk" FOREIGN KEY ("institution_id","loan_id") REFERENCES "public"."staff_loans"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_salary_profiles" ADD CONSTRAINT "staff_salary_profiles_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_salary_profiles" ADD CONSTRAINT "staff_salary_profiles_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_salary_profiles" ADD CONSTRAINT "staff_salary_profiles_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_salary_profiles" ADD CONSTRAINT "staff_salary_profiles_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_salary_profiles" ADD CONSTRAINT "staff_salary_profiles_institution_id_structure_id_salary_structures_institution_id_id_fk" FOREIGN KEY ("institution_id","structure_id") REFERENCES "public"."salary_structures"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_slabs" ADD CONSTRAINT "tax_slabs_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_slabs" ADD CONSTRAINT "tax_slabs_institution_id_tax_table_id_tax_tables_institution_id_id_fk" FOREIGN KEY ("institution_id","tax_table_id") REFERENCES "public"."tax_tables"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_tables" ADD CONSTRAINT "tax_tables_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_lines_slip_idx" ON "payroll_lines" USING btree ("slip_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_one_per_campus_month" ON "payroll_runs" USING btree ("institution_id","campus_id","period") WHERE "payroll_runs"."kind" = 'regular' and "payroll_runs"."status" <> 'discarded';--> statement-breakpoint
CREATE INDEX "payroll_runs_period_idx" ON "payroll_runs" USING btree ("institution_id","period");--> statement-breakpoint
CREATE INDEX "payroll_slips_user_idx" ON "payroll_slips" USING btree ("institution_id","user_id");--> statement-breakpoint
CREATE INDEX "staff_loan_installments_due_idx" ON "staff_loan_installments" USING btree ("institution_id","period","status");--> statement-breakpoint
CREATE INDEX "staff_salary_profiles_user_idx" ON "staff_salary_profiles" USING btree ("institution_id","user_id","effective_from");--> statement-breakpoint
-- ── os-s4 Payroll: row-level security, append-only history, locking, backfills ───────────────
-- Every payroll table is tenant-isolated; the campus-owned ones are also campus-isolated.
SELECT enable_tenant_rls('salary_components');
--> statement-breakpoint
SELECT enable_tenant_rls('salary_structures');
--> statement-breakpoint
SELECT enable_tenant_rls('salary_structure_components');
--> statement-breakpoint
SELECT enable_tenant_rls('tax_tables');
--> statement-breakpoint
SELECT enable_tenant_rls('tax_slabs');
--> statement-breakpoint
SELECT enable_tenant_rls('payroll_settings');
--> statement-breakpoint
SELECT enable_tenant_rls('staff_salary_profiles');
--> statement-breakpoint
SELECT enable_campus_rls('staff_salary_profiles', false);
--> statement-breakpoint
SELECT enable_tenant_rls('staff_loans');
--> statement-breakpoint
SELECT enable_campus_rls('staff_loans', false);
--> statement-breakpoint
SELECT enable_tenant_rls('staff_loan_installments');
--> statement-breakpoint
SELECT enable_campus_rls('staff_loan_installments', false);
--> statement-breakpoint
SELECT enable_tenant_rls('staff_loan_events');
--> statement-breakpoint
SELECT enable_campus_rls('staff_loan_events', false);
--> statement-breakpoint
SELECT enable_tenant_rls('payroll_runs');
--> statement-breakpoint
SELECT enable_campus_rls('payroll_runs', false);
--> statement-breakpoint
SELECT enable_tenant_rls('payroll_slips');
--> statement-breakpoint
SELECT enable_campus_rls('payroll_slips', false);
--> statement-breakpoint
SELECT enable_tenant_rls('payroll_lines');
--> statement-breakpoint
SELECT enable_campus_rls('payroll_lines', false);
--> statement-breakpoint
SELECT enable_tenant_rls('payroll_payments');
--> statement-breakpoint
SELECT enable_campus_rls('payroll_payments', false);
--> statement-breakpoint
-- A salary history and the payments are append-only; a run is never deleted (a draft is "discarded").
REVOKE UPDATE, DELETE ON staff_salary_profiles FROM app_runtime, app_platform;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON payroll_payments FROM app_runtime, app_platform;
--> statement-breakpoint
REVOKE DELETE ON payroll_runs FROM app_runtime, app_platform;
--> statement-breakpoint
-- A locked run is immutable (spec 4.2). A run is locked when it is approved. From then on the ONLY
-- change the database accepts is paying it (approved -> paid, with who, when and the ledger entries);
-- every other column, and every delete, is refused even for raw SQL as app_runtime.
CREATE FUNCTION payroll_runs_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll runs are never deleted' USING ERRCODE = '23514', CONSTRAINT = 'payroll_runs_never_deleted';
  END IF;
  IF OLD.locked_at IS NOT NULL THEN
    IF OLD.status = 'approved' AND NEW.status = 'paid'
       AND (to_jsonb(NEW) - 'status' - 'paid_at' - 'paid_by' - 'ledger_entry_ids')
         = (to_jsonb(OLD) - 'status' - 'paid_at' - 'paid_by' - 'ledger_entry_ids') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'payroll run % is locked and cannot be changed', OLD.id
      USING ERRCODE = '23514', CONSTRAINT = 'payroll_runs_locked_immutable';
  END IF;
  IF NEW.period <> OLD.period OR NEW.campus_id <> OLD.campus_id OR NEW.kind <> OLD.kind
     OR NEW.adjusts_run_id IS DISTINCT FROM OLD.adjusts_run_id THEN
    RAISE EXCEPTION 'a payroll run''s month, campus and kind cannot be changed'
      USING ERRCODE = '23514', CONSTRAINT = 'payroll_runs_identity_fixed';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('submitted', 'discarded'))
    OR (OLD.status = 'submitted' AND NEW.status IN ('draft', 'approved'))) THEN
    RAISE EXCEPTION 'a payroll run cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = '23514', CONSTRAINT = 'payroll_runs_transition';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER payroll_runs_guard BEFORE UPDATE OR DELETE ON payroll_runs
  FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();
--> statement-breakpoint
-- Payslips and their lines change only while the run is a draft (it is recalculated freely); once it is
-- submitted for approval the approver is looking at exactly what will be paid.
CREATE FUNCTION payroll_children_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_run uuid;
  v_status text;
BEGIN
  v_run := CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
  SELECT status INTO v_status FROM payroll_runs WHERE id = v_run;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'payroll run % is not a draft: its payslips cannot change', v_run
      USING ERRCODE = '23514', CONSTRAINT = 'payroll_children_draft_only';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER payroll_slips_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_slips
  FOR EACH ROW EXECUTE FUNCTION payroll_children_guard();
--> statement-breakpoint
CREATE TRIGGER payroll_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_lines
  FOR EACH ROW EXECUTE FUNCTION payroll_children_guard();
--> statement-breakpoint
-- A payment is for exactly one payslip's full net pay, and only of an approved (locked) run.
CREATE FUNCTION payroll_payments_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  v_net integer;
  v_run uuid;
  v_status text;
BEGIN
  SELECT s.net_minor, s.run_id, r.status INTO v_net, v_run, v_status
    FROM payroll_slips s JOIN payroll_runs r ON r.id = s.run_id WHERE s.id = NEW.slip_id;
  IF v_run IS DISTINCT FROM NEW.run_id THEN
    RAISE EXCEPTION 'that payslip is not part of this run' USING ERRCODE = '23514', CONSTRAINT = 'payroll_payments_slip_in_run';
  END IF;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'only an approved, unpaid run can be paid' USING ERRCODE = '23514', CONSTRAINT = 'payroll_payments_run_approved';
  END IF;
  IF NEW.amount_minor <> v_net THEN
    RAISE EXCEPTION 'a payment must be the payslip''s full net pay' USING ERRCODE = '23514', CONSTRAINT = 'payroll_payments_full_net';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER payroll_payments_guard BEFORE INSERT ON payroll_payments
  FOR EACH ROW EXECUTE FUNCTION payroll_payments_guard();
--> statement-breakpoint
-- Payroll is a plan feature from Standard up (decision D1).
UPDATE plans SET features = array_append(features, 'payroll')
  WHERE key IN ('standard', 'enterprise') AND NOT ('payroll' = ANY(features));
--> statement-breakpoint
-- New permissions, into the roles every institution already has. Role rows are tenant data and FORCE
-- row-level security binds this migration, so the tenant is set once per institution (see 0011 / 0017).
-- Owner and Institute Administrator hold every payroll permission; the Accountant reads and manages
-- (and never approves). Administrators and campus administrators get none: pay is not theirs by default.
DO $perm$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles,
        unnest(ARRAY['payroll:read', 'payroll:manage', 'payroll:approve']) AS p
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin')
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles,
        unnest(ARRAY['payroll:read', 'payroll:manage']) AS p
      WHERE institution_id = i.id AND key = 'accountant'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$perm$;
--> statement-breakpoint
-- The salary already typed on each staff profile becomes that person's FIRST salary profile (basic =
-- the salary, no structure yet), effective from their joining date (or today). The paying campus is the
-- campus their staff role is scoped to, else the Main campus. staff_profiles.salary_minor stays where it
-- is. This runs per institution with the tenant set: without it row-level security hides every row
-- and the statement silently inserts nothing (the trap behind 0011 / 0017).
DO $prof$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO staff_salary_profiles (institution_id, campus_id, user_id, basic_minor, effective_from, note)
      SELECT sp.institution_id,
             coalesce(
               (SELECT mr.campus_id FROM membership_roles mr
                  JOIN memberships m ON m.id = mr.membership_id
                  JOIN roles r ON r.id = mr.role_id AND r.institution_id = mr.institution_id
                 WHERE m.institution_id = sp.institution_id AND m.user_id = sp.user_id
                   AND mr.campus_id IS NOT NULL AND r.key NOT IN ('student', 'guardian')
                 ORDER BY mr.campus_id LIMIT 1),
               (SELECT c.id FROM campuses c WHERE c.institution_id = sp.institution_id
                 ORDER BY (c.code = 'main') DESC, c.created_at LIMIT 1)),
             sp.user_id, sp.salary_minor,
             least(coalesce(sp.joined_on, current_date), current_date),
             'Carried over from the staff profile'
        FROM staff_profiles sp
       WHERE sp.institution_id = i.id AND sp.salary_minor > 0
         AND NOT EXISTS (SELECT 1 FROM staff_salary_profiles p
                          WHERE p.institution_id = sp.institution_id AND p.user_id = sp.user_id);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$prof$;
