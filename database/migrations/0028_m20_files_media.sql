CREATE TABLE "files" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"kind" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"original_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "files_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "files_kind" CHECK ("files"."kind" in ('image', 'audio', 'pdf')),
	CONSTRAINT "files_size" CHECK ("files"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "question_bank" ADD COLUMN "media_file_id" uuid;--> statement-breakpoint
ALTER TABLE "question_bank" ADD COLUMN "skill" text;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD COLUMN "media_file_id" uuid;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD COLUMN "skill" text;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_institution_id_uploaded_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","uploaded_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_institution_id_media_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","media_file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_institution_id_media_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","media_file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Uploaded files (quiz images and audio, later lesson media): a tenant table owned by a campus.
SELECT enable_tenant_rls('files');
--> statement-breakpoint
SELECT enable_campus_rls('files', false);
