-- Students and parents may confirm a WhatsApp number (stored sealed) instead of an email at first sign-in.
ALTER TABLE "users" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contact_phone_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_contact_phone_sealed" CHECK ("users"."contact_phone" like 'v1.%');
