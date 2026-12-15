CREATE TABLE "admission_assessments" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"held_on" date NOT NULL,
	"assessor_user_id" uuid,
	"scores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_assessments_result" CHECK ("admission_assessments"."result" in ('pending', 'pass', 'fail', 'waitlist'))
);
--> statement-breakpoint
CREATE TABLE "admission_settings" (
	"institution_id" uuid PRIMARY KEY NOT NULL,
	"decision_approval" boolean DEFAULT false NOT NULL,
	"public_form_enabled" boolean DEFAULT false NOT NULL,
	"sources" text[] DEFAULT '{"Walk-in","Phone call","Website form","Referral","Social media","Event","Other"}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "admission_stages" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"position" smallint NOT NULL,
	"kind" text DEFAULT 'open' NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "admission_stages_key" UNIQUE("institution_id","key"),
	CONSTRAINT "admission_stages_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "admission_stages_kind" CHECK ("admission_stages"."kind" in ('open', 'approved', 'rejected', 'withdrawn', 'enrolled'))
);
--> statement-breakpoint
CREATE TABLE "enquiries" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"child_name" text NOT NULL,
	"date_of_birth" date,
	"gender" text,
	"b_form" text,
	"b_form_hash" text,
	"desired_class" text,
	"source" text NOT NULL,
	"guardian_name" text NOT NULL,
	"guardian_phone" text NOT NULL,
	"guardian_phone_hash" text NOT NULL,
	"guardian_email" text,
	"stage_id" uuid NOT NULL,
	"owner_user_id" uuid,
	"next_follow_up_on" date,
	"proposed_decision" text,
	"proposed_reason" text,
	"proposed_by" uuid,
	"decision" text,
	"decision_note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"student_id" uuid,
	"enrol_key" uuid,
	"enrolled_at" timestamp with time zone,
	"merged_into" uuid,
	"merged_at" timestamp with time zone,
	"idempotency_key" uuid,
	"submitted_via" text DEFAULT 'staff' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiries_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "enquiries_student_key" UNIQUE("institution_id","student_id"),
	CONSTRAINT "enquiries_enrol_key" UNIQUE("institution_id","enrol_key"),
	CONSTRAINT "enquiries_idempotency_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "enquiries_gender" CHECK ("enquiries"."gender" is null or "enquiries"."gender" in ('male', 'female', 'other')),
	CONSTRAINT "enquiries_via" CHECK ("enquiries"."submitted_via" in ('staff', 'public')),
	CONSTRAINT "enquiries_proposed" CHECK ("enquiries"."proposed_decision" is null or "enquiries"."proposed_decision" in ('approve', 'reject')),
	CONSTRAINT "enquiries_decision" CHECK ("enquiries"."decision" is null or "enquiries"."decision" in ('approved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "enquiry_activities" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"from_stage_id" uuid,
	"to_stage_id" uuid,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_activities_kind" CHECK ("enquiry_activities"."kind" in ('created', 'note', 'call', 'visit', 'whatsapp', 'stage_change', 'follow_up', 'assessment', 'decision', 'document', 'merge', 'enrolled'))
);
--> statement-breakpoint
CREATE TABLE "enquiry_documents" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"kind" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"original_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_documents_type" CHECK ("enquiry_documents"."doc_type" in ('b_form', 'birth_certificate', 'previous_result', 'photo', 'other')),
	CONSTRAINT "enquiry_documents_kind" CHECK ("enquiry_documents"."kind" in ('image', 'pdf')),
	CONSTRAINT "enquiry_documents_size" CHECK ("enquiry_documents"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "admission_assessments" ADD CONSTRAINT "admission_assessments_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_assessments" ADD CONSTRAINT "admission_assessments_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_assessments" ADD CONSTRAINT "admission_assessments_institution_id_enquiry_id_enquiries_institution_id_id_fk" FOREIGN KEY ("institution_id","enquiry_id") REFERENCES "public"."enquiries"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_settings" ADD CONSTRAINT "admission_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_stages" ADD CONSTRAINT "admission_stages_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_institution_id_stage_id_admission_stages_institution_id_id_fk" FOREIGN KEY ("institution_id","stage_id") REFERENCES "public"."admission_stages"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_institution_id_student_id_students_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_id") REFERENCES "public"."students"("institution_id","user_id") ON DELETE SET NULL ("student_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_activities" ADD CONSTRAINT "enquiry_activities_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_activities" ADD CONSTRAINT "enquiry_activities_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_activities" ADD CONSTRAINT "enquiry_activities_institution_id_enquiry_id_enquiries_institution_id_id_fk" FOREIGN KEY ("institution_id","enquiry_id") REFERENCES "public"."enquiries"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_documents" ADD CONSTRAINT "enquiry_documents_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_documents" ADD CONSTRAINT "enquiry_documents_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_documents" ADD CONSTRAINT "enquiry_documents_institution_id_enquiry_id_enquiries_institution_id_id_fk" FOREIGN KEY ("institution_id","enquiry_id") REFERENCES "public"."enquiries"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admission_assessments_enquiry_idx" ON "admission_assessments" USING btree ("institution_id","enquiry_id");--> statement-breakpoint
CREATE INDEX "enquiries_stage_idx" ON "enquiries" USING btree ("institution_id","stage_id");--> statement-breakpoint
CREATE INDEX "enquiries_phone_idx" ON "enquiries" USING btree ("institution_id","guardian_phone_hash");--> statement-breakpoint
CREATE INDEX "enquiries_bform_idx" ON "enquiries" USING btree ("institution_id","b_form_hash");--> statement-breakpoint
CREATE INDEX "enquiries_created_idx" ON "enquiries" USING btree ("institution_id","created_at");--> statement-breakpoint
CREATE INDEX "enquiry_activities_enquiry_idx" ON "enquiry_activities" USING btree ("institution_id","enquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "enquiry_documents_enquiry_idx" ON "enquiry_documents" USING btree ("institution_id","enquiry_id");
--> statement-breakpoint
-- Search by child name (the Enquiries list), same trigram approach as 0036.
CREATE INDEX "enquiries_child_name_trgm" ON "enquiries" USING gin ("child_name" gin_trgm_ops);
--> statement-breakpoint
-- Row-level security: every table is tenant-isolated; the operational ones are also campus-scoped.
SELECT enable_tenant_rls('admission_settings'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('admission_stages'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('enquiries'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('enquiries'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('enquiry_activities'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('enquiry_activities'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('enquiry_documents'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('enquiry_documents'::regclass, false);
--> statement-breakpoint
SELECT enable_tenant_rls('admission_assessments'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('admission_assessments'::regclass, false);
--> statement-breakpoint
-- An enquiry's history is append-only: no UPDATE or DELETE for the application roles (as 0008).
REVOKE UPDATE, DELETE ON enquiry_activities FROM app_runtime, app_platform;
--> statement-breakpoint
-- Admissions come with Standard and Enterprise (decision D1). Plans are platform data (no RLS).
UPDATE plans SET features = array_append(features, 'admissions')
  WHERE key IN ('standard', 'enterprise') AND NOT ('admissions' = ANY (features));
--> statement-breakpoint
-- New permissions for the roles that run an admission desk (roles has row-level security: loop per organization).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles,
        unnest(ARRAY['admissions:read', 'admissions:manage']) AS p
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin', 'administrator', 'campus_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
