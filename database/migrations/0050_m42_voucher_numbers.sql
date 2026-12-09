ALTER TABLE "institution_settings" ADD COLUMN "logo" "bytea";--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "logo_type" text;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "bank_name" text;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "bank_account_title" text;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "bank_account_no" text;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "bank_iban" text;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "voucher_no" integer NOT NULL GENERATED ALWAYS AS IDENTITY (sequence name "fee_vouchers_voucher_no_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 100001 CACHE 1);--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_voucher_no_key" UNIQUE("voucher_no");