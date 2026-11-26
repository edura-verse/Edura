-- Owner rule 2026-11-26: plan upgrades need Edura's approval (requested_plan_id, already there, plus
-- the headcount the school gave), and each plan caps students and teachers. Students count
-- active + pending payment; teachers count active members with the Teacher role.
-- Enterprise has no student cap ("450+"). Plans are platform data (no RLS), so no tenant loop.
ALTER TABLE "subscriptions" ADD COLUMN "requested_headcount" jsonb;--> statement-breakpoint
UPDATE plans SET limits = limits || '{"max_students": 180, "max_teachers": 15}' WHERE key = 'basic';--> statement-breakpoint
UPDATE plans SET limits = limits || '{"max_students": 450, "max_teachers": 35}' WHERE key = 'standard';--> statement-breakpoint
UPDATE plans SET limits = limits || '{"max_teachers": 150}' WHERE key = 'enterprise';
