CREATE TABLE "dm_files" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"kind" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"original_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"duration_s" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dm_files_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "dm_files_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "dm_files_kind" CHECK ("dm_files"."kind" in ('image', 'video', 'audio', 'voice', 'doc')),
	CONSTRAINT "dm_files_size" CHECK ("dm_files"."size_bytes" > 0),
	CONSTRAINT "dm_files_duration" CHECK ("dm_files"."duration_s" is null or "dm_files"."duration_s" between 0 and 300)
);
--> statement-breakpoint
ALTER TABLE "dm_messages" DROP CONSTRAINT "dm_messages_body";--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "file_id" uuid;--> statement-breakpoint
ALTER TABLE "dm_files" ADD CONSTRAINT "dm_files_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_files" ADD CONSTRAINT "dm_files_institution_id_uploaded_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","uploaded_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_institution_id_file_id_dm_files_institution_id_id_fk" FOREIGN KEY ("institution_id","file_id") REFERENCES "public"."dm_files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_file" UNIQUE("file_id");--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_body" CHECK (length(btrim("dm_messages"."body")) > 0 or "dm_messages"."file_id" is not null);--> statement-breakpoint
-- Chat attachments (spec docs/superpowers/specs/2026-12-02-chat-attachments-design.md). Like the
-- conversations: tenant isolation plus RESTRICTIVE rules, kept forever (no change or removal).
SELECT enable_tenant_rls('dm_files');
--> statement-breakpoint
REVOKE UPDATE, DELETE ON dm_files FROM app_runtime;
--> statement-breakpoint
-- Readable by its uploader (preview before sending), by whoever can see a message that carries it
-- (the dm_messages participant rule applies inside this subquery), and in super-admin review mode.
CREATE POLICY dm_file_read ON dm_files AS RESTRICTIVE FOR SELECT TO app_runtime
  USING (uploaded_by = nullif(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.dm_review', true) = 'on'
    OR EXISTS (SELECT 1 FROM dm_messages m WHERE m.file_id = dm_files.id));
--> statement-breakpoint
CREATE POLICY dm_file_write ON dm_files AS RESTRICTIVE FOR INSERT TO app_runtime
  WITH CHECK (uploaded_by = nullif(current_setting('app.user_id', true), '')::uuid);
