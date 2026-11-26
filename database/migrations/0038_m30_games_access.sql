CREATE TABLE "game_class_names" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "game_class_names_campus_id_name_pk" PRIMARY KEY("campus_id","name"),
	CONSTRAINT "game_class_names_name" CHECK (length("game_class_names"."name") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "game_class_names" ADD CONSTRAINT "game_class_names_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_class_names" ADD CONSTRAINT "game_class_names_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Which class names have Play & Learn, per campus. Campus-owned tenant table.
SELECT enable_tenant_rls('game_class_names'::regclass);
--> statement-breakpoint
SELECT enable_campus_rls('game_class_names'::regclass, false);
--> statement-breakpoint
-- games:manage is new: give it to the roles that could make games before (they all held
-- assessments:manage): Owners, Teachers and the standard administrator roles. Per organization with
-- the tenant set, because roles and role_permissions force row-level security (see 0017).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'games:manage' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'teacher', 'administrator', 'campus_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
