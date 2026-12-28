ALTER TABLE "students" ADD COLUMN "free_trial_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "payment_proof" "bytea";--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "payment_proof_type" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "payment_proof_at" timestamp with time zone;