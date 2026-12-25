-- Email codes (owner 2026-12-25): a code whose email could not be sent does not count against the
-- quota, and a student or parent may put off confirming an email once, for 7 days.
ALTER TABLE "otp_codes" ADD COLUMN "send_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contact_email_due_at" timestamp with time zone;
