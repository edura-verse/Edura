ALTER TABLE "audit_log" ADD COLUMN "campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Inside a campus: that campus's entries plus organization-level ones; org level: everything.
SELECT enable_campus_rls('audit_log', true);
