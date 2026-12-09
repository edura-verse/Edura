CREATE TABLE "meeting_captions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"recording_id" uuid NOT NULL,
	"at_ms" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "meeting_captions_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "meeting_captions_text" CHECK (length("meeting_captions"."text") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "meeting_recordings" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"status" text DEFAULT 'recording' NOT NULL,
	"object_key" text NOT NULL,
	"upload_id" text NOT NULL,
	"parts" integer DEFAULT 0 NOT NULL,
	"bytes" bigint,
	"last_part_at" timestamp with time zone,
	CONSTRAINT "meeting_recordings_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "meeting_recordings_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "meeting_recordings_status" CHECK ("meeting_recordings"."status" in ('recording', 'ready', 'deleted', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "meeting_captions" ADD CONSTRAINT "meeting_captions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_captions" ADD CONSTRAINT "meeting_captions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_captions" ADD CONSTRAINT "meeting_captions_institution_id_recording_id_meeting_recordings_institution_id_id_fk" FOREIGN KEY ("institution_id","recording_id") REFERENCES "public"."meeting_recordings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_captions" ADD CONSTRAINT "meeting_captions_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_institution_id_meeting_id_meetings_institution_id_id_fk" FOREIGN KEY ("institution_id","meeting_id") REFERENCES "public"."meetings"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_captions_recording_idx" ON "meeting_captions" USING btree ("recording_id","at_ms");--> statement-breakpoint
CREATE INDEX "meeting_recordings_meeting_idx" ON "meeting_recordings" USING btree ("meeting_id","started_at");--> statement-breakpoint
-- Meeting recordings: tenant tables owned by the campus the meeting was made in.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['meeting_recordings', 'meeting_captions']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['meeting_recordings', 'meeting_captions']) AS t;
--> statement-breakpoint
-- The hourly recordings sweep (spec 2026-12-09 §4) asks which organizations have work: a recording
-- past its 72 hours, or an upload with no new part for 10 minutes. It then works inside each one
-- with that tenant set. Same shape as webhook_due_institutions (0051).
CREATE FUNCTION recording_due_institutions()
RETURNS TABLE (o_institution_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_org text := current_setting('app.org_level', true);
  i record;
  l_ids uuid[] := '{}';
BEGIN
  PERFORM set_config('app.org_level', 'on', true);
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    IF EXISTS (
      SELECT 1 FROM meeting_recordings r
      WHERE r.institution_id = i.id AND (
        (r.status = 'ready' AND r.expires_at <= now())
        OR (r.status = 'recording' AND coalesce(r.last_part_at, r.started_at) < now() - interval '10 minutes'))
    ) THEN
      l_ids := l_ids || i.id;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_org, ''), true);
  RETURN QUERY SELECT unnest(l_ids);
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION recording_due_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION recording_due_institutions() TO app_runtime;
