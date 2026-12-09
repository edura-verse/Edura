-- No Free plan (owner 2026-12-09): every plan starts with a 14-day free trial of that plan. The Free
-- plan is switched off (kept, not deleted, for its history and old events); a school still on it
-- moves to a 14-day Basic trial. subscriptions has row-level security, so each school is updated
-- with its own tenant set (see 0018).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT s.institution_id AS id FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE p.key = 'free' LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    UPDATE subscriptions SET plan_id = (SELECT id FROM plans WHERE key = 'basic'),
      status = 'trial', trial_ends_on = current_date + 14
    WHERE institution_id = i.id AND plan_id = (SELECT id FROM plans WHERE key = 'free');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
--> statement-breakpoint
UPDATE plans SET active = false WHERE key = 'free';
