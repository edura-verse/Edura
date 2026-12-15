CREATE TABLE "comms_channel_settings" (
	"institution_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"provider" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comms_channel_settings_institution_id_channel_pk" PRIMARY KEY("institution_id","channel"),
	CONSTRAINT "comms_channel_settings_channel" CHECK ("comms_channel_settings"."channel" in ('email', 'sms', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "comms_preferences" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"opted_out" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comms_preferences_institution_id_user_id_channel_pk" PRIMARY KEY("institution_id","user_id","channel"),
	CONSTRAINT "comms_preferences_channel" CHECK ("comms_preferences"."channel" in ('email', 'sms', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "comms_settings" (
	"institution_id" uuid PRIMARY KEY NOT NULL,
	"fee_before_days" smallint[] DEFAULT '{}' NOT NULL,
	"fee_after_days" smallint[] DEFAULT '{}' NOT NULL,
	"fee_channels" text[] DEFAULT '{}' NOT NULL,
	"absence_channels" text[] DEFAULT '{}' NOT NULL,
	"fee_whatsapp_template_id" uuid,
	"absence_whatsapp_template_id" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_campaigns" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"audience" jsonb NOT NULL,
	"channels" text[] NOT NULL,
	"vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"template_id" uuid,
	"whatsapp_template_id" uuid,
	"emergency" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"announcement_id" uuid,
	"recipients" integer,
	"idempotency_key" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_campaigns_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "message_campaigns_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "message_campaigns_idempotency" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "message_campaigns_status" CHECK ("message_campaigns"."status" in ('draft', 'scheduled', 'sending', 'done', 'cancelled')),
	CONSTRAINT "message_campaigns_kind" CHECK ("message_campaigns"."kind" in ('announcement', 'notice', 'class_message', 'event', 'exam', 'fee_reminder', 'attendance_alert'))
);
--> statement-breakpoint
CREATE TABLE "message_templates" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"channel" text NOT NULL,
	"purpose" text DEFAULT 'general' NOT NULL,
	"name" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"variables" text[] DEFAULT '{}' NOT NULL,
	"provider_template" text,
	"provider_status" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_templates_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "message_templates_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "message_templates_name" UNIQUE("institution_id","channel","name","language"),
	CONSTRAINT "message_templates_channel" CHECK ("message_templates"."channel" in ('in_app', 'email', 'sms', 'whatsapp')),
	CONSTRAINT "message_templates_purpose" CHECK ("message_templates"."purpose" in ('general', 'fee_reminder', 'absence', 'exam', 'result', 'holiday', 'emergency')),
	CONSTRAINT "message_templates_language" CHECK ("message_templates"."language" in ('en', 'ur')),
	CONSTRAINT "message_templates_provider_status" CHECK ("message_templates"."provider_status" is null or "message_templates"."provider_status" in ('draft', 'submitted', 'approved', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_status";--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "rendered" jsonb;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "bypassed_opt_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "emergency" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "comms_channel_settings" ADD CONSTRAINT "comms_channel_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comms_preferences" ADD CONSTRAINT "comms_preferences_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comms_preferences" ADD CONSTRAINT "comms_preferences_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comms_settings" ADD CONSTRAINT "comms_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD CONSTRAINT "message_campaigns_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD CONSTRAINT "message_campaigns_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_campaigns_status_idx" ON "message_campaigns" USING btree ("institution_id","status","scheduled_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_due_idx" ON "notification_deliveries" USING btree ("status","next_attempt_at") WHERE "notification_deliveries"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "notification_deliveries_campaign_idx" ON "notification_deliveries" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_deliveries_ref" ON "notification_deliveries" USING btree ("provider","provider_ref") WHERE "notification_deliveries"."provider_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_announcement_recipient" ON "notifications" USING btree ("announcement_id","recipient_user_id") WHERE "notifications"."announcement_id" is not null;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_status" CHECK ("notification_deliveries"."status" in ('queued', 'sent', 'delivered', 'failed', 'unknown', 'skipped', 'not_configured'));

--> statement-breakpoint
-- Stage 6 (Communication hub): tenant isolation for every new table; campus isolation for campaigns
-- (NULL campus = the whole organization, as announcements).
SELECT enable_tenant_rls('message_templates'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('message_campaigns'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('message_campaigns'::regclass, true);
--> statement-breakpoint
SELECT enable_tenant_rls('comms_preferences'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('comms_channel_settings'::regclass);
--> statement-breakpoint
SELECT enable_tenant_rls('comms_settings'::regclass);
--> statement-breakpoint
-- Plan feature comms_channels (decision D1): Standard and Enterprise.
UPDATE plans SET features = array_append(features, 'comms_channels')
  WHERE key IN ('standard', 'enterprise') AND NOT ('comms_channels' = ANY (features));
--> statement-breakpoint
-- New permission comms:configure (provider settings, automations, emergency notices): Owner and
-- Institute Administrator, per organization (role_permissions has forced row-level security).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'comms:configure' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
