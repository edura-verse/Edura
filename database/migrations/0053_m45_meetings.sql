CREATE TABLE "meeting_attendance" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"first_joined_at" timestamp with time zone NOT NULL,
	"last_joined_at" timestamp with time zone NOT NULL,
	"last_left_at" timestamp with time zone,
	"seconds" integer DEFAULT 0 NOT NULL,
	"joins" integer DEFAULT 1 NOT NULL,
	"removed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "meeting_attendance_meeting_id_user_id_pk" PRIMARY KEY("meeting_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "meeting_board_ops" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"author_user_id" uuid NOT NULL,
	"op" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_board_ops_meeting_id_seq_pk" PRIMARY KEY("meeting_id","seq")
);
--> statement-breakpoint
CREATE TABLE "meeting_invites" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"banned_at" timestamp with time zone,
	"banned_by" uuid,
	CONSTRAINT "meeting_invites_meeting_id_user_id_pk" PRIMARY KEY("meeting_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "meeting_messages" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"sender_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_messages_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "meeting_messages_body" CHECK (length("meeting_messages"."body") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"host_user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_min" smallint,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"join_code" text NOT NULL,
	"audience" jsonb DEFAULT '{}' NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"waiting_room" boolean DEFAULT false NOT NULL,
	"chat_open" boolean DEFAULT true NOT NULL,
	"board_open" boolean DEFAULT false NOT NULL,
	"board_edit" boolean DEFAULT false NOT NULL,
	"board" jsonb DEFAULT '{}' NOT NULL,
	"board_seq" bigint DEFAULT 0 NOT NULL,
	"reminded_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meetings_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "meetings_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "meetings_join_code_key" UNIQUE("join_code"),
	CONSTRAINT "meetings_status" CHECK ("meetings"."status" in ('scheduled', 'live', 'ended', 'cancelled')),
	CONSTRAINT "meetings_title" CHECK (length("meetings"."title") between 1 and 120),
	CONSTRAINT "meetings_duration" CHECK ("meetings"."duration_min" is null or "meetings"."duration_min" between 5 and 600)
);
--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_institution_id_meeting_id_meetings_institution_id_id_fk" FOREIGN KEY ("institution_id","meeting_id") REFERENCES "public"."meetings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_board_ops" ADD CONSTRAINT "meeting_board_ops_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_board_ops" ADD CONSTRAINT "meeting_board_ops_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_board_ops" ADD CONSTRAINT "meeting_board_ops_institution_id_meeting_id_meetings_institution_id_id_fk" FOREIGN KEY ("institution_id","meeting_id") REFERENCES "public"."meetings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_board_ops" ADD CONSTRAINT "meeting_board_ops_institution_id_author_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","author_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_invites" ADD CONSTRAINT "meeting_invites_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_invites" ADD CONSTRAINT "meeting_invites_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_invites" ADD CONSTRAINT "meeting_invites_institution_id_meeting_id_meetings_institution_id_id_fk" FOREIGN KEY ("institution_id","meeting_id") REFERENCES "public"."meetings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_invites" ADD CONSTRAINT "meeting_invites_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_invites" ADD CONSTRAINT "meeting_invites_institution_id_banned_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","banned_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD CONSTRAINT "meeting_messages_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD CONSTRAINT "meeting_messages_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD CONSTRAINT "meeting_messages_institution_id_meeting_id_meetings_institution_id_id_fk" FOREIGN KEY ("institution_id","meeting_id") REFERENCES "public"."meetings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_messages" ADD CONSTRAINT "meeting_messages_institution_id_sender_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","sender_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_institution_id_host_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","host_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_invites_user_idx" ON "meeting_invites" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "meeting_messages_meeting_idx" ON "meeting_messages" USING btree ("meeting_id","created_at");--> statement-breakpoint
CREATE INDEX "meetings_host_idx" ON "meetings" USING btree ("host_user_id","starts_at");--> statement-breakpoint
-- Live meetings: tenant tables owned by the campus the meeting was made in.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['meetings', 'meeting_invites',
  'meeting_attendance', 'meeting_messages', 'meeting_board_ops']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['meetings', 'meeting_invites',
  'meeting_attendance', 'meeting_messages', 'meeting_board_ops']) AS t;
--> statement-breakpoint
-- Owner decision 2026-12-02: Live Meetings is an Enterprise feature. Plans are platform data (no RLS).
UPDATE plans SET features = array_append(features, 'meetings')
  WHERE key = 'enterprise' AND NOT 'meetings' = ANY(features);
--> statement-breakpoint
-- meetings:host is new: give it to the roles that teach or run the school. Per organization with
-- the tenant set, because roles and role_permissions force row-level security (see 0017).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'meetings:host' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'teacher', 'administrator', 'campus_admin', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
