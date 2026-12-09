-- Where families pay (owner request 2026-12-09): the Super Admin keeps a list of payment entries
-- (a bank account, or a note such as "pay in cash at the office"); one is the organization default,
-- and an institute or campus can point at another. Fee vouchers print the entry for their campus.
-- The school-level bank columns of 0050 move into this list.
CREATE TABLE "org_payment_details" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid DEFAULT current_org_id() NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"bank_name" text,
	"branch_name" text,
	"branch_code" text,
	"account_title" text,
	"account_no" text,
	"iban" text,
	"note" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_payment_details_kind" CHECK ("org_payment_details"."kind" in ('bank', 'note')),
	CONSTRAINT "org_payment_details_complete" CHECK (("org_payment_details"."kind" = 'bank' and "org_payment_details"."bank_name" is not null and ("org_payment_details"."account_no" is not null or "org_payment_details"."iban" is not null))
        or ("org_payment_details"."kind" = 'note' and "org_payment_details"."note" is not null))
);
--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "payment_detail_id" uuid;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "payment_detail_id" uuid;--> statement-breakpoint
ALTER TABLE "org_payment_details" ADD CONSTRAINT "org_payment_details_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "org_payment_details_one_default" ON "org_payment_details" USING btree ("organization_id") WHERE "org_payment_details"."is_default";--> statement-breakpoint
ALTER TABLE "institution_settings" ADD CONSTRAINT "institution_settings_payment_detail_id_org_payment_details_id_fk" FOREIGN KEY ("payment_detail_id") REFERENCES "public"."org_payment_details"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_payment_detail_id_org_payment_details_id_fk" FOREIGN KEY ("payment_detail_id") REFERENCES "public"."org_payment_details"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Visible and changeable only inside the own organization (as organization_admins, 0041); the API
-- also checks the caller is a Super Admin before any change. Families read it via their vouchers.
ALTER TABLE org_payment_details ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON org_payment_details TO app_runtime
  USING (organization_id = current_org_id()) WITH CHECK (organization_id = current_org_id());--> statement-breakpoint
CREATE POLICY platform_all ON org_payment_details TO app_platform USING (true) WITH CHECK (true);--> statement-breakpoint
-- Existing bank details become an entry of the organization, assigned to their institute, and the
-- organization default when it has none yet. institution_settings forces row-level security, so
-- set the tenant per institution (see 0017).
DO $do$
DECLARE
  i record;
  s record;
  v_id uuid;
BEGIN
  FOR i IN SELECT id, organization_id, legal_name FROM institutions ORDER BY created_at LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    SELECT * INTO s FROM institution_settings WHERE institution_id = i.id;
    IF FOUND AND (s.bank_account_no IS NOT NULL OR s.bank_iban IS NOT NULL) THEN
      INSERT INTO org_payment_details (organization_id, kind, label, bank_name, account_title, account_no, iban, is_default)
        VALUES (i.organization_id, 'bank', coalesce(s.display_name, i.legal_name),
          coalesce(s.bank_name, 'Bank'), s.bank_account_title, s.bank_account_no, s.bank_iban,
          NOT EXISTS (SELECT 1 FROM org_payment_details d WHERE d.organization_id = i.organization_id AND d.is_default))
        RETURNING id INTO v_id;
      UPDATE institution_settings SET payment_detail_id = v_id WHERE institution_id = i.id;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
ALTER TABLE "institution_settings" DROP COLUMN "bank_name";--> statement-breakpoint
ALTER TABLE "institution_settings" DROP COLUMN "bank_account_title";--> statement-breakpoint
ALTER TABLE "institution_settings" DROP COLUMN "bank_account_no";--> statement-breakpoint
ALTER TABLE "institution_settings" DROP COLUMN "bank_iban";