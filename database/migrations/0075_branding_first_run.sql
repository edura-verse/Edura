-- A new organization's owner must choose the organization's branding (name, logo, colour) before
-- using the portal (owner request 2026-12-23: two-step sign-in first, then branding, then the
-- portal). The flag is set when an organization signs up and cleared when its branding is saved.
-- Default false: every organization that exists today, and every organization created by a path
-- other than sign-up, is not held up.
ALTER TABLE "institution_settings" ADD COLUMN "branding_pending" boolean DEFAULT false NOT NULL;
