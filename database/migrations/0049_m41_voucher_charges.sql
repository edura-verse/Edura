ALTER TABLE "fee_vouchers" ADD COLUMN "charges" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "late_fee_mode" text;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD COLUMN "late_fee_minor" integer;--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_charges_array" CHECK (jsonb_typeof("fee_vouchers"."charges") = 'array');--> statement-breakpoint
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_late_fee" CHECK (("fee_vouchers"."late_fee_mode" is null and "fee_vouchers"."late_fee_minor" is null) or ("fee_vouchers"."late_fee_mode" in ('once', 'day', 'week', 'month') and "fee_vouchers"."late_fee_minor" > 0));