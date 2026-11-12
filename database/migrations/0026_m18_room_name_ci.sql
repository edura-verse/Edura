ALTER TABLE "rooms" DROP CONSTRAINT "rooms_tenant_name_key";--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_tenant_name_key" ON "rooms" USING btree ("institution_id","campus_id",lower("name"));