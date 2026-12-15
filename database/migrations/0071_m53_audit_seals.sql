CREATE TABLE "audit_seals" (
	"institution_id" uuid NOT NULL,
	"day" date NOT NULL,
	"row_count" integer NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_seals_institution_id_day_pk" PRIMARY KEY("institution_id","day")
);
--> statement-breakpoint
ALTER TABLE "audit_seals" ADD CONSTRAINT "audit_seals_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
SELECT enable_tenant_rls('audit_seals');
--> statement-breakpoint
-- Insert-only, like the audit log it seals: a seal is never rewritten by the app.
REVOKE UPDATE, DELETE ON audit_seals FROM app_runtime, app_platform;
