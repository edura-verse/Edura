-- Three plans (owner decision 2026-11-23): Basic, Standard, Enterprise, each with its own
-- effective-dated per-student price. Plans and prices are platform data (no RLS), so no tenant loop
-- is needed. Existing subscriptions keep their plan row: the old Standard row becomes Basic and the
-- old Pro row becomes Enterprise.
ALTER TABLE "plans" ADD COLUMN "position" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE plans SET key = 'basic', name = 'Basic', position = 1, features = ARRAY[]::text[],
  limits = '{"max_campuses": 1}' WHERE key = 'standard';--> statement-breakpoint
UPDATE plans SET key = 'enterprise', name = 'Enterprise', position = 3,
  features = ARRAY['finance', 'report_cards', 'staff_attendance', 'custom_roles', 'library',
                   'incidents', 'requisitions', 'learning', 'literacy', 'games'],
  limits = '{}' WHERE key = 'pro';--> statement-breakpoint
INSERT INTO plans (key, name, position, features, limits) VALUES
  ('standard', 'Standard', 2,
   ARRAY['finance', 'report_cards', 'staff_attendance', 'custom_roles', 'library', 'incidents',
         'requisitions'],
   '{"max_campuses": 2}');--> statement-breakpoint
-- The existing price rows (PKR 20 + 30) were Basic's.
UPDATE pricing_rules SET plan_id = (SELECT id FROM plans WHERE key = 'basic');--> statement-breakpoint
INSERT INTO pricing_rules (plan_id, effective_from, enrollment_fee_minor, monthly_fee_minor, monthly_min_minor, monthly_max_minor)
  SELECT id, date '2026-01-01', 2000, 4000, 4000, 4000 FROM plans WHERE key = 'standard'
  UNION ALL
  SELECT id, date '2026-01-01', 2500, 5000, 5000, 5000 FROM plans WHERE key = 'enterprise';--> statement-breakpoint
ALTER TABLE "pricing_rules" ALTER COLUMN "plan_id" SET NOT NULL;
