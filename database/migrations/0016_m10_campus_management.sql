ALTER TABLE "academic_sessions" DROP CONSTRAINT "academic_sessions_tenant_name_key";--> statement-breakpoint
ALTER TABLE "classes" DROP CONSTRAINT "classes_tenant_name_key";--> statement-breakpoint
ALTER TABLE "rooms" DROP CONSTRAINT "rooms_tenant_name_key";--> statement-breakpoint
ALTER TABLE "sections" DROP CONSTRAINT "sections_tenant_name_key";--> statement-breakpoint
ALTER TABLE "subjects" DROP CONSTRAINT "subjects_tenant_name_key";--> statement-breakpoint
ALTER TABLE "timetable_periods" DROP CONSTRAINT "timetable_periods_tenant_no_key";--> statement-breakpoint
ALTER TABLE "books" DROP CONSTRAINT "books_tenant_isbn_key";--> statement-breakpoint
ALTER TABLE "students" DROP CONSTRAINT "students_tenant_admission_key";--> statement-breakpoint
ALTER TABLE "aptitude_skills" DROP CONSTRAINT "aptitude_skills_name_key";--> statement-breakpoint
ALTER TABLE "grade_bands" DROP CONSTRAINT "grade_bands_min_key";--> statement-breakpoint
ALTER TABLE "grade_bands" DROP CONSTRAINT "grade_bands_grade_key";--> statement-breakpoint
DROP INDEX "academic_sessions_one_current";--> statement-breakpoint
DROP INDEX "terms_one_current";--> statement-breakpoint
ALTER TABLE "membership_roles" DROP CONSTRAINT "membership_roles_membership_id_role_id_pk";--> statement-breakpoint
CREATE UNIQUE INDEX "academic_sessions_one_current" ON "academic_sessions" USING btree ("institution_id",coalesce("campus_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "academic_sessions"."is_current";--> statement-breakpoint
CREATE UNIQUE INDEX "terms_one_current" ON "terms" USING btree ("institution_id",coalesce("campus_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "terms"."is_current";--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_tenant_name_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","name");--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_tenant_name_key" UNIQUE("institution_id","campus_id","name");--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_tenant_name_key" UNIQUE("institution_id","campus_id","name");--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_tenant_name_key" UNIQUE("institution_id","campus_id","name");--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_tenant_name_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","name");--> statement-breakpoint
ALTER TABLE "timetable_periods" ADD CONSTRAINT "timetable_periods_tenant_no_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","period_no");--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_tenant_isbn_key" UNIQUE("institution_id","campus_id","isbn");--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_admission_key" UNIQUE("institution_id","campus_id","admission_no");--> statement-breakpoint
ALTER TABLE "aptitude_skills" ADD CONSTRAINT "aptitude_skills_name_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","name");--> statement-breakpoint
ALTER TABLE "grade_bands" ADD CONSTRAINT "grade_bands_min_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","min_percent");--> statement-breakpoint
ALTER TABLE "grade_bands" ADD CONSTRAINT "grade_bands_grade_key" UNIQUE NULLS NOT DISTINCT("institution_id","campus_id","grade");--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_scope_key" UNIQUE NULLS NOT DISTINCT("membership_id","role_id","campus_id");--> statement-breakpoint
-- Standard (template) roles are shared definitions: one per organization, assignable in every
-- campus. Slice 1 stamped them with the campus they were first created in, which hid them from
-- other campuses and made re-creating them collide with roles_tenant_key_key.
UPDATE "roles" SET "campus_id" = NULL WHERE "is_system" AND "campus_id" IS NOT NULL;--> statement-breakpoint
-- New permission (spec §4.1): create, rename and archive campuses, appoint vice administrators.
-- Owners hold every permission; existing Owner roles gain it here, new ones get it at sign-up.
INSERT INTO "role_permissions" ("institution_id", "role_id", "permission_key")
SELECT "institution_id", "id", 'campuses:manage' FROM "roles" WHERE "key" = 'owner'
ON CONFLICT DO NOTHING;
