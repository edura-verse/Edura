-- A person's request to the Super Admin to correct an email or number the school typed.
CREATE TABLE "contact_change_requests" (
	"institution_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"field" text NOT NULL,
	"value" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "contact_change_requests_field" CHECK ("contact_change_requests"."field" in ('email', 'phone')),
	CONSTRAINT "contact_change_requests_status" CHECK ("contact_change_requests"."status" in ('pending', 'approved', 'rejected')),
	CONSTRAINT "contact_change_requests_sealed" CHECK ("contact_change_requests"."value" like 'v1.%')
);
--> statement-breakpoint
ALTER TABLE "contact_change_requests" ADD CONSTRAINT "contact_change_requests_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_change_requests" ADD CONSTRAINT "contact_change_requests_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contact_change_requests_one_pending" ON "contact_change_requests" USING btree ("institution_id","user_id","field") WHERE "contact_change_requests"."status" = 'pending';--> statement-breakpoint
SELECT enable_tenant_rls('contact_change_requests'::regclass);
