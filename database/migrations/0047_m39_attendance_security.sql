CREATE TABLE "check_in_attempts" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"photo_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_faces" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"template" real[] NOT NULL,
	"photo_key" text,
	"consent_at" timestamp with time zone NOT NULL,
	"enrolled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rescans_allowed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "staff_faces_institution_id_user_id_pk" PRIMARY KEY("institution_id","user_id"),
	CONSTRAINT "staff_faces_template" CHECK (array_length("staff_faces"."template", 1) = 128),
	CONSTRAINT "staff_faces_rescans" CHECK ("staff_faces"."rescans_allowed" between 0 and 1)
);
--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "minutes_late" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "method" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "photo_key" text;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD COLUMN "evidence" jsonb;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "radius_m" integer DEFAULT 150 NOT NULL;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "wifi_ips" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "require_wifi" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "staff_arrive_by" time;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "late_grace_min" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "school_starts" time;--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN "school_ends" time;--> statement-breakpoint
ALTER TABLE "check_in_attempts" ADD CONSTRAINT "check_in_attempts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_in_attempts" ADD CONSTRAINT "check_in_attempts_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_faces" ADD CONSTRAINT "staff_faces_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_faces" ADD CONSTRAINT "staff_faces_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_in_attempts_user_time" ON "check_in_attempts" USING btree ("institution_id","user_id","created_at");--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_method" CHECK ("staff_attendance"."method" in ('face', 'manual'));--> statement-breakpoint
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_radius" CHECK ("campuses"."radius_m" between 50 and 1000);--> statement-breakpoint
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_grace" CHECK ("campuses"."late_grace_min" between 0 and 240);--> statement-breakpoint
ALTER TABLE "campuses" ADD CONSTRAINT "campuses_point" CHECK (("campuses"."lat" is null) = ("campuses"."lng" is null) and ("campuses"."lat" is null or ("campuses"."lat" between -90 and 90 and "campuses"."lng" between -180 and 180)));--> statement-breakpoint
-- Attendance security (spec docs/superpowers/specs/2026-12-05-attendance-security-design.md).
-- Face templates and refused check-ins are tenant data like their neighbours.
SELECT enable_tenant_rls('staff_faces');
--> statement-breakpoint
SELECT enable_tenant_rls('check_in_attempts');
--> statement-breakpoint
-- New permission faces:manage (Owner only). role_permissions FORCE row-level security, so the
-- backfill sets the tenant per institution (the 0016/0017 trap).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'faces:manage' FROM roles
      WHERE institution_id = i.id AND key = 'owner'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
