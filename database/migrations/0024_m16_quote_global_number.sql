-- One quote number sequence for every organization: Q-10001, Q-10002... unique on the portal.
CREATE SEQUENCE IF NOT EXISTS quote_number_seq START 10001;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE quote_number_seq TO app_runtime, app_platform;
--> statement-breakpoint
ALTER TABLE "quotes" DROP CONSTRAINT "quotes_tenant_number_key";--> statement-breakpoint
ALTER TABLE "quotes" ALTER COLUMN "number" SET DEFAULT nextval('quote_number_seq');--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_number_key" UNIQUE("number");