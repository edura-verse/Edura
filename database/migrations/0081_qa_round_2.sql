CREATE TABLE "message_group_members" (
	"institution_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "message_group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "message_groups" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_groups_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "message_groups_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "message_groups_name" UNIQUE("institution_id","created_by","name")
);
--> statement-breakpoint
ALTER TABLE "institute_policies" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "institute_policies" ADD COLUMN "previous_id" uuid;--> statement-breakpoint
ALTER TABLE "institute_policies" ADD COLUMN "roles" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "institute_policies" ADD COLUMN "file_name" text;--> statement-breakpoint
ALTER TABLE "institute_policies" ADD COLUMN "file_type" text;--> statement-breakpoint
ALTER TABLE "institute_policies" ADD COLUMN "file" "bytea";--> statement-breakpoint
ALTER TABLE "custom_fields" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "message_group_members" ADD CONSTRAINT "message_group_members_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_group_members" ADD CONSTRAINT "message_group_members_institution_id_group_id_message_groups_institution_id_id_fk" FOREIGN KEY ("institution_id","group_id") REFERENCES "public"."message_groups"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_group_members" ADD CONSTRAINT "message_group_members_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_groups" ADD CONSTRAINT "message_groups_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_groups" ADD CONSTRAINT "message_groups_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "institute_policies_previous_idx" ON "institute_policies" USING btree ("previous_id");--> statement-breakpoint
-- Own message groups belong to the organization, like conversations.
SELECT enable_tenant_rls('message_groups'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('message_group_members'::regclass);
--> statement-breakpoint
-- A policy's text never changes (0068). Who may read it can, and the document is attached to a
-- version straight after it is added.
GRANT UPDATE (roles, file, file_name, file_type) ON institute_policies TO app_runtime;
