ALTER TABLE "exam_papers" ADD COLUMN "setter_user_id" uuid;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "paper_status" text;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "paper" jsonb;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "paper_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_setter_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","setter_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_paper_status" CHECK (("exam_papers"."setter_user_id" is null and "exam_papers"."paper_status" is null) or ("exam_papers"."setter_user_id" is not null and "exam_papers"."paper_status" in ('draft', 'submitted', 'returned', 'approved')));--> statement-breakpoint
-- New permission papers:review for the Owner and the administrator roles. role_permissions FORCE
-- row-level security, so the backfill sets the tenant per institution (the 0016/0017 trap).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'papers:review' FROM roles
      WHERE institution_id = i.id AND key IN ('owner', 'administrator', 'campus_admin', 'institute_admin')
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
