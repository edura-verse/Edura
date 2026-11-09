CREATE TABLE "staff_subjects" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	CONSTRAINT "staff_subjects_institution_id_user_id_subject_id_pk" PRIMARY KEY("institution_id","user_id","subject_id")
);
--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "salary_minor" integer;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "specialization" text;--> statement-breakpoint
ALTER TABLE "staff_subjects" ADD CONSTRAINT "staff_subjects_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_subjects" ADD CONSTRAINT "staff_subjects_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_subjects" ADD CONSTRAINT "staff_subjects_institution_id_subject_id_subjects_institution_id_id_fk" FOREIGN KEY ("institution_id","subject_id") REFERENCES "public"."subjects"("institution_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_salary" CHECK ("staff_profiles"."salary_minor" is null or "staff_profiles"."salary_minor" >= 0);--> statement-breakpoint
SELECT enable_tenant_rls('staff_subjects');
--> statement-breakpoint
-- Employee IDs are now given automatically: the organization name's first three letters and a
-- running number (demoschool -> DEM-0001). Staff who have none get one, oldest first. Run per
-- organization with the tenant set: these tables FORCE row-level security (see 0017).
DO $do$
DECLARE
  i record;
  m record;
  prefix text;
  n int;
BEGIN
  FOR i IN SELECT id, legal_name FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    prefix := coalesce(nullif(upper(left(regexp_replace(i.legal_name, '[^A-Za-z0-9]', '', 'g'), 3)), ''), 'EMP');
    SELECT coalesce(max(substring(employee_id FROM '^' || prefix || '-(\d+)$')::int), 0) INTO n
      FROM staff_profiles WHERE institution_id = i.id;
    FOR m IN
      SELECT ms.user_id FROM memberships ms
      WHERE ms.institution_id = i.id
        AND EXISTS (SELECT 1 FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
                    WHERE mr.membership_id = ms.id AND r.key NOT IN ('student', 'guardian'))
        AND NOT EXISTS (SELECT 1 FROM staff_profiles sp WHERE sp.institution_id = i.id
                        AND sp.user_id = ms.user_id AND sp.employee_id IS NOT NULL)
      ORDER BY ms.created_at
    LOOP
      n := n + 1;
      INSERT INTO staff_profiles (institution_id, user_id, employee_id)
        VALUES (i.id, m.user_id, prefix || '-' || lpad(n::text, 4, '0'))
        ON CONFLICT (institution_id, user_id) DO UPDATE SET employee_id = excluded.employee_id;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.org_level', '', true);
END
$do$;
