ALTER TABLE "promotions" DROP CONSTRAINT "promotions_action";--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_status_valid";--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD COLUMN "hold_back" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "class_enrolments" ADD COLUMN "hold_note" text;--> statement-breakpoint
ALTER TABLE "classes" ADD COLUMN "level" smallint;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_level_range" CHECK ("classes"."level" is null or "classes"."level" between 0 and 14);--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_action" CHECK ("promotions"."action" in ('promoted', 'repeated', 'transferred', 'left', 'graduated'));--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_status_valid" CHECK ("memberships"."status" in ('invited', 'active', 'suspended', 'removed', 'pending_payment', 'alumni'));
--> statement-breakpoint
-- Existing classes get their place on the PG..Grade 12 ladder from their name where it is clear
-- ("Grade 5", "Class 5-A", "KG", "Nursery", "PG"/"Play Group", "Prep"); the rest stay NULL and the
-- administrator sets them on the Classes screen. FORCE RLS binds the migrator, so the tenant is set
-- per organization (see 0017).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE classes SET level = CASE
        WHEN name ~* '^\s*(pg|play\s*group)\M' THEN 0
        WHEN name ~* '^\s*nursery\M' THEN 1
        WHEN name ~* '^\s*(kg|kindergarten|prep)\M' THEN 2
        WHEN name ~* '^\s*(grade|class)\s*(1[0-2]|[1-9])\M'
          THEN 2 + substring(name from '(?i)^\s*(?:grade|class)\s*(1[0-2]|[1-9])')::int
      END
    WHERE institution_id = i.id AND level IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
