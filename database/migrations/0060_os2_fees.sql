CREATE TABLE "bank_statement_lines" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"statement_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"posted_on" date NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"reference" text,
	"credit_minor" integer NOT NULL,
	"status" text DEFAULT 'unmatched' NOT NULL,
	"payment_id" uuid,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"matched_by" text,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "bank_statement_lines_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "bank_statement_lines_no_key" UNIQUE("statement_id","line_no"),
	CONSTRAINT "bank_statement_lines_status" CHECK ("bank_statement_lines"."status" in ('unmatched', 'suggested', 'ambiguous', 'confirmed', 'ignored')),
	CONSTRAINT "bank_statement_lines_credit" CHECK ("bank_statement_lines"."credit_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "bank_statements" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"filename" text NOT NULL,
	"line_count" integer NOT NULL,
	"imported_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statements_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "bank_statements_tenant_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "fee_heads" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_heads_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_heads_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "fee_heads_kind" CHECK ("fee_heads"."kind" in ('monthly', 'annual', 'admission', 'registration', 'exam', 'transport', 'other')),
	CONSTRAINT "fee_heads_name" CHECK (length(trim("fee_heads"."name")) between 2 and 60)
);
--> statement-breakpoint
CREATE TABLE "fee_receipts" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"receipt_no" integer NOT NULL,
	"student_user_id" uuid NOT NULL,
	"total_minor" integer NOT NULL,
	"received_on" date NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"source" text DEFAULT 'counter' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"idempotency_key" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_receipts_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_receipts_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "fee_receipts_no_key" UNIQUE("institution_id","receipt_no"),
	CONSTRAINT "fee_receipts_total_positive" CHECK ("fee_receipts"."total_minor" > 0),
	CONSTRAINT "fee_receipts_source" CHECK ("fee_receipts"."source" in ('counter', 'online'))
);
--> statement-breakpoint
CREATE TABLE "fee_refunds" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"reason" text NOT NULL,
	"refunded_on" date NOT NULL,
	"recorded_by" uuid NOT NULL,
	"idempotency_key" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_refunds_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_refunds_request_key" UNIQUE("request_id"),
	CONSTRAINT "fee_refunds_amount_positive" CHECK ("fee_refunds"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "fee_requests" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"voucher_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"method" text,
	"reference" text,
	"adjustment_kind" text,
	"on_date" date,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"idempotency_key" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_requests_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "fee_requests_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "fee_requests_kind" CHECK ("fee_requests"."kind" in ('refund', 'adjustment')),
	CONSTRAINT "fee_requests_amount" CHECK ("fee_requests"."amount_minor" <> 0),
	CONSTRAINT "fee_requests_status" CHECK ("fee_requests"."status" in ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "fee_requests_reason" CHECK (length(trim("fee_requests"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "fee_settings" (
	"institution_id" uuid NOT NULL,
	"sibling_enabled" boolean DEFAULT false NOT NULL,
	"sibling_second_bps" integer DEFAULT 0 NOT NULL,
	"sibling_third_bps" integer DEFAULT 0 NOT NULL,
	"sibling_head_id" uuid,
	"last_receipt_no" integer DEFAULT 0 NOT NULL,
	"adjustment_threshold_minor" integer,
	"gateway_provider" text,
	"gateway_enabled" boolean DEFAULT false NOT NULL,
	"statement_mapping" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_settings_institution_id_pk" PRIMARY KEY("institution_id"),
	CONSTRAINT "fee_settings_bps" CHECK ("fee_settings"."sibling_second_bps" between 0 and 10000 and "fee_settings"."sibling_third_bps" between 0 and 10000),
	CONSTRAINT "fee_settings_threshold" CHECK ("fee_settings"."adjustment_threshold_minor" is null or "fee_settings"."adjustment_threshold_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "student_concessions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"fee_head_id" uuid,
	"kind" text NOT NULL,
	"bps" integer,
	"fixed_minor" integer,
	"from_date" date NOT NULL,
	"to_date" date,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" uuid NOT NULL,
	"approved_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_concessions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "student_concessions_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "student_concessions_kind" CHECK ("student_concessions"."kind" in ('scholarship', 'discount', 'concession')),
	CONSTRAINT "student_concessions_amount" CHECK (("student_concessions"."bps" is not null and "student_concessions"."fixed_minor" is null and "student_concessions"."bps" between 1 and 10000) or ("student_concessions"."bps" is null and "student_concessions"."fixed_minor" > 0)),
	CONSTRAINT "student_concessions_dates" CHECK ("student_concessions"."to_date" is null or "student_concessions"."to_date" >= "student_concessions"."from_date"),
	CONSTRAINT "student_concessions_status" CHECK ("student_concessions"."status" in ('pending', 'active', 'rejected', 'ended')),
	CONSTRAINT "student_concessions_reason" CHECK (length(trim("student_concessions"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_events" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"intent_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" text,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_events_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "payment_events_event_key" UNIQUE("provider","event_id"),
	CONSTRAINT "payment_events_outcome" CHECK ("payment_events"."outcome" in ('applied', 'ignored', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "payment_intents" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"payer_user_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"status" text DEFAULT 'created' NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"checkout_url" text,
	"receipt_id" uuid,
	"failure_reason" text,
	"idempotency_key" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_intents_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "payment_intents_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "payment_intents_amount_positive" CHECK ("payment_intents"."amount_minor" > 0),
	CONSTRAINT "payment_intents_status" CHECK ("payment_intents"."status" in ('created', 'pending', 'succeeded', 'failed', 'expired', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "fee_adjustments" DROP CONSTRAINT "fee_adjustments_kind";--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_payments" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "fee_head_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "parent_voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "installment_no" integer;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "installment_count" integer;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "split_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD COLUMN "fee_head_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_institution_id_statement_id_bank_statements_institution_id_id_fk" FOREIGN KEY ("institution_id","statement_id") REFERENCES "public"."bank_statements"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_institution_id_imported_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","imported_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_heads" ADD CONSTRAINT "fee_heads_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_receipts" ADD CONSTRAINT "fee_receipts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_receipts" ADD CONSTRAINT "fee_receipts_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_receipts" ADD CONSTRAINT "fee_receipts_institution_id_student_user_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_institution_id_voucher_id_fee_vouchers_institution_id_id_fk" FOREIGN KEY ("institution_id","voucher_id") REFERENCES "public"."fee_vouchers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_institution_id_request_id_fee_requests_institution_id_id_fk" FOREIGN KEY ("institution_id","request_id") REFERENCES "public"."fee_requests"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_requests" ADD CONSTRAINT "fee_requests_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_requests" ADD CONSTRAINT "fee_requests_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_requests" ADD CONSTRAINT "fee_requests_institution_id_voucher_id_fee_vouchers_institution_id_id_fk" FOREIGN KEY ("institution_id","voucher_id") REFERENCES "public"."fee_vouchers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_settings" ADD CONSTRAINT "fee_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_settings" ADD CONSTRAINT "fee_settings_institution_id_sibling_head_id_fee_heads_institution_id_id_fk" FOREIGN KEY ("institution_id","sibling_head_id") REFERENCES "public"."fee_heads"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_institution_id_student_user_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_institution_id_fee_head_id_fee_heads_institution_id_id_fk" FOREIGN KEY ("institution_id","fee_head_id") REFERENCES "public"."fee_heads"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_institution_id_requested_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","requested_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_institution_id_intent_id_payment_intents_institution_id_id_fk" FOREIGN KEY ("institution_id","intent_id") REFERENCES "public"."payment_intents"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_institution_id_voucher_id_fee_vouchers_institution_id_id_fk" FOREIGN KEY ("institution_id","voucher_id") REFERENCES "public"."fee_vouchers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_institution_id_receipt_id_fee_receipts_institution_id_id_fk" FOREIGN KEY ("institution_id","receipt_id") REFERENCES "public"."fee_receipts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_lines_payment_once" ON "bank_statement_lines" USING btree ("institution_id","payment_id") WHERE "bank_statement_lines"."status" = 'confirmed';--> statement-breakpoint
CREATE INDEX "bank_statement_lines_statement_idx" ON "bank_statement_lines" USING btree ("statement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_heads_name_key" ON "fee_heads" USING btree ("institution_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "fee_receipts_idempotency" ON "fee_receipts" USING btree ("institution_id","idempotency_key") WHERE "fee_receipts"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "fee_receipts_student_idx" ON "fee_receipts" USING btree ("student_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_refunds_idempotency" ON "fee_refunds" USING btree ("institution_id","idempotency_key") WHERE "fee_refunds"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "fee_refunds_voucher_idx" ON "fee_refunds" USING btree ("voucher_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_requests_idempotency" ON "fee_requests" USING btree ("institution_id","idempotency_key") WHERE "fee_requests"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "fee_requests_voucher_idx" ON "fee_requests" USING btree ("voucher_id");--> statement-breakpoint
CREATE INDEX "student_concessions_student_idx" ON "student_concessions" USING btree ("student_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_intents_provider_ref" ON "payment_intents" USING btree ("provider","provider_ref") WHERE "payment_intents"."provider_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_intents_idempotency" ON "payment_intents" USING btree ("institution_id","idempotency_key") WHERE "payment_intents"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "payment_intents_voucher_idx" ON "payment_intents" USING btree ("voucher_id");--> statement-breakpoint
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_institution_id_receipt_id_fee_receipts_institution_id_id_fk" FOREIGN KEY ("institution_id","receipt_id") REFERENCES "public"."fee_receipts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_parent_fk" FOREIGN KEY ("institution_id","parent_voucher_id") REFERENCES "public"."fee_vouchers"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_institution_id_fee_head_id_fee_heads_institution_id_id_fk" FOREIGN KEY ("institution_id","fee_head_id") REFERENCES "public"."fee_heads"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_institution_id_fee_head_id_fee_heads_institution_id_id_fk" FOREIGN KEY ("institution_id","fee_head_id") REFERENCES "public"."fee_heads"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_payments_idempotency" ON "fee_payments" USING btree ("institution_id","idempotency_key") WHERE "fee_payments"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "fee_payments_receipt_idx" ON "fee_payments" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "fee_vouchers_parent_idx" ON "fee_vouchers" USING btree ("parent_voucher_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_adjustments_idempotency" ON "fee_adjustments" USING btree ("institution_id","idempotency_key") WHERE "fee_adjustments"."idempotency_key" is not null;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_installment" CHECK (("fee_vouchers"."parent_voucher_id" is null and "fee_vouchers"."installment_no" is null and "fee_vouchers"."installment_count" is null) or ("fee_vouchers"."parent_voucher_id" is not null and "fee_vouchers"."installment_no" between 1 and "fee_vouchers"."installment_count" and "fee_vouchers"."installment_count" between 2 and 12));--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_kind" CHECK ("fee_adjustments"."kind" in ('scholarship', 'discount', 'sibling_discount', 'concession', 'waiver', 'late_fee', 'custom', 'installment_split'));
--> statement-breakpoint

-- ── os-s2 hand-written part ─────────────────────────────────────────────────────────────────────
-- Row-level security on every new table: tenant isolation, plus the campus fence on campus-owned rows.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['fee_heads', 'fee_settings', 'student_concessions',
  'fee_requests', 'fee_refunds', 'fee_receipts', 'bank_statements', 'bank_statement_lines',
  'payment_intents', 'payment_events']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['student_concessions', 'fee_requests',
  'fee_refunds', 'fee_receipts', 'payment_intents']) AS t;
--> statement-breakpoint
-- Money history is append-only: a refund, a receipt and a provider event are never edited or removed.
REVOKE UPDATE, DELETE ON fee_refunds, fee_receipts, payment_events FROM app_runtime, app_platform;
--> statement-breakpoint

-- One definition of what a voucher is worth: price plus adjustments, minus what was received, where
-- received = payments less refunds. paid_minor is therefore "received, net of refunds" and
-- net_minor - paid_minor = balance_minor still holds for every reader. New columns go last.
CREATE OR REPLACE VIEW fee_voucher_balances WITH (security_invoker = true) AS
SELECT v.institution_id, v.id, v.student_user_id, v.title, v.due_on, v.created_at,
  v.amount_minor AS gross_minor,
  coalesce(a.total, 0)::int AS adjustments_minor,
  (v.amount_minor + coalesce(a.total, 0))::int AS net_minor,
  (coalesce(p.paid, 0) - coalesce(r.refunded, 0))::int AS paid_minor,
  (v.amount_minor + coalesce(a.total, 0) - coalesce(p.paid, 0) + coalesce(r.refunded, 0))::int AS balance_minor,
  coalesce(p.paid, 0)::int AS payments_minor,
  coalesce(r.refunded, 0)::int AS refunded_minor
FROM fee_vouchers v
LEFT JOIN (SELECT voucher_id, sum(amount_minor) AS total FROM fee_adjustments GROUP BY voucher_id) a ON a.voucher_id = v.id
LEFT JOIN (SELECT voucher_id, sum(amount_minor) AS paid FROM fee_payments GROUP BY voucher_id) p ON p.voucher_id = v.id
LEFT JOIN (SELECT voucher_id, sum(amount_minor) AS refunded FROM fee_refunds GROUP BY voucher_id) r ON r.voucher_id = v.id;
--> statement-breakpoint

-- A refund exists only for an approved refund request of the same voucher and amount, and never
-- hands back more than was received. Corrections are new rows, so the guard checks inserts only.
CREATE FUNCTION fee_refunds_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fee_requests q WHERE q.institution_id = NEW.institution_id AND q.id = NEW.request_id
      AND q.kind = 'refund' AND q.status = 'approved' AND q.voucher_id = NEW.voucher_id AND q.amount_minor = NEW.amount_minor) THEN
    RAISE EXCEPTION 'a refund needs an approved refund request' USING ERRCODE = '23514';
  END IF;
  IF NEW.amount_minor + coalesce((SELECT sum(amount_minor) FROM fee_refunds WHERE voucher_id = NEW.voucher_id), 0)
      > coalesce((SELECT sum(amount_minor) FROM fee_payments WHERE voucher_id = NEW.voucher_id), 0) THEN
    RAISE EXCEPTION 'a refund cannot be more than was received' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER fee_refunds_guard BEFORE INSERT ON fee_refunds FOR EACH ROW EXECUTE FUNCTION fee_refunds_guard();
--> statement-breakpoint

-- A decided request is final: no approving a rejected refund, no editing what was approved.
CREATE FUNCTION fee_requests_final() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'this request was already decided' USING ERRCODE = '23514';
  END IF;
  IF NEW.voucher_id <> OLD.voucher_id OR NEW.amount_minor <> OLD.amount_minor OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'a request cannot be changed, only decided' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER fee_requests_final BEFORE UPDATE ON fee_requests FOR EACH ROW EXECUTE FUNCTION fee_requests_final();
--> statement-breakpoint
CREATE FUNCTION student_concessions_final() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.student_user_id <> OLD.student_user_id OR NEW.bps IS DISTINCT FROM OLD.bps
     OR NEW.fixed_minor IS DISTINCT FROM OLD.fixed_minor OR NEW.from_date <> OLD.from_date
     OR NEW.fee_head_id IS DISTINCT FROM OLD.fee_head_id THEN
    RAISE EXCEPTION 'a concession cannot be changed; end it and add a new one' USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('rejected', 'ended') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'this concession is already % ', OLD.status USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'active' AND NEW.status NOT IN ('active', 'ended') THEN
    RAISE EXCEPTION 'an active concession can only be ended' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER student_concessions_final BEFORE UPDATE ON student_concessions FOR EACH ROW EXECUTE FUNCTION student_concessions_final();
--> statement-breakpoint

-- Every existing payment gets a receipt of its own, numbered per institute in the order it was
-- recorded. fee_payments, fee_receipts and fee_settings force row-level security, so the tenant is
-- set per institution (see 0017). Then receipt_id becomes mandatory.
DO $do$
DECLARE
  i record;
  pay record;
  n int;
  r_id uuid;
BEGIN
  FOR i IN SELECT id FROM institutions ORDER BY created_at LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    n := 0;
    FOR pay IN SELECT fp.id, fp.campus_id, fp.amount_minor, fp.received_on, fp.method, fp.reference, fp.recorded_by, fp.recorded_at, v.student_user_id
               FROM fee_payments fp JOIN fee_vouchers v ON v.id = fp.voucher_id AND v.institution_id = fp.institution_id
               WHERE fp.institution_id = i.id ORDER BY fp.recorded_at, fp.id LOOP
      n := n + 1;
      INSERT INTO fee_receipts (institution_id, campus_id, receipt_no, student_user_id, total_minor, received_on, method, reference, recorded_by, created_at)
        VALUES (i.id, pay.campus_id, n, pay.student_user_id, pay.amount_minor, pay.received_on, pay.method, pay.reference, pay.recorded_by, pay.recorded_at)
        RETURNING id INTO r_id;
      UPDATE fee_payments SET receipt_id = r_id WHERE id = pay.id;
    END LOOP;
    IF n > 0 THEN
      INSERT INTO fee_settings (institution_id, last_receipt_no) VALUES (i.id, n)
        ON CONFLICT (institution_id) DO UPDATE SET last_receipt_no = excluded.last_receipt_no;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
ALTER TABLE "fee_payments" ALTER COLUMN "receipt_id" SET NOT NULL;
