CREATE TABLE "certificate_designs" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"file_id" uuid NOT NULL,
	"orientation" text NOT NULL,
	"fields" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "certificate_designs_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "certificate_designs_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "certificate_designs_orientation" CHECK ("certificate_designs"."orientation" in ('landscape', 'portrait'))
);
--> statement-breakpoint
CREATE TABLE "certificates" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"class_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"template_key" text,
	"design_id" uuid,
	"issued_on" date NOT NULL,
	"serial" text NOT NULL,
	"issued_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "certificates_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "certificates_serial" UNIQUE("serial"),
	CONSTRAINT "certificates_kind" CHECK ("certificates"."kind" in ('merit', 'attendance', 'sports', 'completion', 'position', 'participation', 'custom')),
	CONSTRAINT "certificates_look" CHECK (("certificates"."template_key" is null) <> ("certificates"."design_id" is null)),
	CONSTRAINT "certificates_revoked" CHECK (("certificates"."revoked_at" is null) = ("certificates"."revoked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "leaderboard_weights" jsonb DEFAULT '{"exams":30,"tests":20,"quizzes":15,"attendance":15,"homework":10,"behaviour":10}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "certificate_template" text DEFAULT 'classic-navy' NOT NULL;--> statement-breakpoint
ALTER TABLE "certificate_designs" ADD CONSTRAINT "certificate_designs_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_designs" ADD CONSTRAINT "certificate_designs_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_designs" ADD CONSTRAINT "certificate_designs_institution_id_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificate_designs" ADD CONSTRAINT "certificate_designs_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_issued_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","issued_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_revoked_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","revoked_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_class_id_classes_institution_id_id_fk" FOREIGN KEY ("institution_id","class_id") REFERENCES "public"."classes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_institution_id_design_id_certificate_designs_institution_id_id_fk" FOREIGN KEY ("institution_id","design_id") REFERENCES "public"."certificate_designs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "certificates_student_idx" ON "certificates" USING btree ("student_user_id");--> statement-breakpoint
-- Certificates and class leaderboard (spec docs/superpowers/specs/2026-12-08-certificates-leaderboard-design.md).
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['certificate_designs', 'certificates']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['certificate_designs', 'certificates']) AS t;
--> statement-breakpoint
-- Issued certificates are kept: revoking sets revoked_at, nothing is deleted.
REVOKE DELETE ON certificates FROM app_runtime;
