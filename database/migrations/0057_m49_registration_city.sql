-- Registration asks for the city (owner request 2026-12-09), next to the address, phone and
-- contact email the school settings already had.
ALTER TABLE "institution_settings" ADD COLUMN "city" text;