ALTER TABLE "quotes" ADD COLUMN "kind" text DEFAULT 'students' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "from_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "headcount" jsonb;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "estimate_minor" integer;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_from_plan_id_plans_id_fk" FOREIGN KEY ("from_plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_one_open_upgrade" ON "quotes" USING btree ("institution_id") WHERE "quotes"."kind" = 'plan_upgrade' and "quotes"."status" = 'submitted';--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_kind" CHECK ("quotes"."kind" in ('students', 'plan_upgrade'));--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_kind_plan" CHECK (("quotes"."kind" = 'students' and "quotes"."plan_id" is null) or ("quotes"."kind" = 'plan_upgrade' and "quotes"."plan_id" is not null));--> statement-breakpoint
-- Upgrades already waiting for Edura get a Q-number too: the latest request's member is the
-- creator, the institute's first campus the home, and the estimate is the institute's active
-- students on the requested plan's monthly price (as the Billing page showed it). quotes,
-- subscriptions and memberships have row-level security that binds the migrator, so this runs per
-- institute with its tenant set (same shape as 0014).
DO $do$
DECLARE i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    PERFORM set_config('app.org_level', 'on', true);
    INSERT INTO "quotes" ("institution_id", "campus_id", "status", "enrollment_minor", "monthly_minor", "priced_on", "created_by", "created_at", "forwarded_by", "forwarded_at", "kind", "plan_id", "from_plan_id", "headcount", "estimate_minor")
    SELECT s."institution_id",
      (SELECT c."id" FROM "campuses" c WHERE c."institution_id" = s."institution_id" ORDER BY c."created_at" LIMIT 1),
      'submitted', pr."enrollment_fee_minor", pr."monthly_fee_minor", current_date, e."actor"::uuid, e."at", e."actor"::uuid, e."at",
      'plan_upgrade', s."requested_plan_id", s."plan_id", s."requested_headcount",
      pr."monthly_fee_minor" * (SELECT count(*) FROM "memberships" m JOIN "students" st ON st."institution_id" = m."institution_id" AND st."user_id" = m."user_id" WHERE m."institution_id" = s."institution_id" AND m."status" = 'active')
    FROM "subscriptions" s
    JOIN LATERAL (SELECT * FROM "pricing_rules" r WHERE r."plan_id" = s."requested_plan_id" AND r."effective_from" <= current_date ORDER BY r."effective_from" DESC LIMIT 1) pr ON true
    JOIN LATERAL (SELECT se."actor", se."at" FROM "subscription_events" se WHERE se."institution_id" = s."institution_id" AND se."event" = 'plan_requested' ORDER BY se."at" DESC LIMIT 1) e ON true
    WHERE s."institution_id" = i.id
      AND s."requested_plan_id" IS NOT NULL
      AND EXISTS (SELECT 1 FROM "campuses" c WHERE c."institution_id" = s."institution_id")
      AND e."actor" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND NOT EXISTS (SELECT 1 FROM "quotes" q WHERE q."institution_id" = s."institution_id" AND q."kind" = 'plan_upgrade' AND q."status" = 'submitted');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.org_level', '', true);
END
$do$;
