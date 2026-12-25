-- An organization may connect a domain it owns, so its people can sign in at edura.<domain> (for
-- example edura.zenithofficial.com) as well as at the Edura-made address (owner request 2026-12-24).
-- The domain is stored lower-case with a random token. It becomes live only after the owner has put
-- that token in a DNS TXT record at the domain (custom_domain_verified_at), so nobody can claim a
-- domain they do not control. A verified domain belongs to one organization.
ALTER TABLE "institution_settings" ADD COLUMN "custom_domain" text;
--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "custom_domain_token" text;
--> statement-breakpoint
ALTER TABLE "institution_settings" ADD COLUMN "custom_domain_verified_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "institution_settings" ADD CONSTRAINT "institution_settings_custom_domain_format" CHECK ("custom_domain" IS NULL OR "custom_domain" ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$');
--> statement-breakpoint
CREATE UNIQUE INDEX "institution_settings_custom_domain_verified" ON "institution_settings" USING btree ("custom_domain") WHERE "custom_domain_verified_at" IS NOT NULL;
--> statement-breakpoint
-- The public host lookup (which organization owns this verified domain) has no tenant yet, so it
-- goes through one narrow definer function, the same shape as api_key_resolve (0051): a policy that
-- shows exactly one verified row, to the function owner only, and only while the function runs.
CREATE POLICY definer_domain ON institution_settings FOR SELECT TO app_migrator
  USING (custom_domain = nullif(current_setting('app.domain_lookup', true), '') AND custom_domain_verified_at IS NOT NULL);
--> statement-breakpoint
CREATE FUNCTION institution_slug_for_domain(p_domain text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_inst uuid;
  v_slug text;
BEGIN
  PERFORM set_config('app.domain_lookup', lower(p_domain), true);
  SELECT s.institution_id INTO v_inst FROM institution_settings s
    WHERE s.custom_domain = lower(p_domain) AND s.custom_domain_verified_at IS NOT NULL;
  PERFORM set_config('app.domain_lookup', '', true);
  IF v_inst IS NULL THEN RETURN NULL; END IF;
  SELECT i.slug INTO v_slug FROM institutions i WHERE i.id = v_inst AND i.status = 'active';
  RETURN v_slug;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION institution_slug_for_domain(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION institution_slug_for_domain(text) TO app_runtime;
