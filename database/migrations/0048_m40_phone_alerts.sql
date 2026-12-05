CREATE TABLE "phone_sightings" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"session_ids" uuid[] DEFAULT '{}' NOT NULL,
	"device_id" text,
	"on_wifi" boolean DEFAULT false NOT NULL,
	"location" text DEFAULT 'none' NOT NULL,
	"distance_m" integer,
	"accuracy_m" integer,
	"page_seen" boolean DEFAULT false NOT NULL,
	"alerted_at" timestamp with time zone,
	"closed_as" text,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	CONSTRAINT "phone_sightings_student_day" UNIQUE("institution_id","student_user_id","on_date"),
	CONSTRAINT "phone_sightings_location" CHECK ("phone_sightings"."location" in ('inside', 'outside', 'denied', 'unavailable', 'none')),
	CONSTRAINT "phone_sightings_closed" CHECK ("phone_sightings"."closed_as" is null or "phone_sightings"."closed_as" in ('collected', 'school_device'))
);
--> statement-breakpoint
CREATE TABLE "school_devices" (
	"institution_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_devices_institution_id_device_id_pk" PRIMARY KEY("institution_id","device_id"),
	CONSTRAINT "school_devices_id" CHECK (length("school_devices"."device_id") between 8 and 64)
);
--> statement-breakpoint
ALTER TABLE "phone_sightings" ADD CONSTRAINT "phone_sightings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_sightings" ADD CONSTRAINT "phone_sightings_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_sightings" ADD CONSTRAINT "phone_sightings_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_devices" ADD CONSTRAINT "school_devices_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "phone_sightings_day" ON "phone_sightings" USING btree ("institution_id","on_date");--> statement-breakpoint
-- Student phone alerts (spec docs/superpowers/specs/2026-12-05-attendance-security-design.md part B).
SELECT enable_tenant_rls('phone_sightings');
--> statement-breakpoint
SELECT enable_campus_rls('phone_sightings', false);
--> statement-breakpoint
SELECT enable_tenant_rls('school_devices');
--> statement-breakpoint
-- New plan feature, on the same plans as staff attendance. plans is global (no tenant).
UPDATE plans SET features = array_append(features, 'phone_alerts')
  WHERE 'staff_attendance' = ANY(features) AND NOT ('phone_alerts' = ANY(features));
