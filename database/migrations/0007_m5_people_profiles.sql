CREATE TABLE "staff_profiles" (
	"institution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"employee_id" text,
	"designation" text,
	"department" text,
	"phone" text,
	"qualifications" text,
	"joined_on" date,
	"archived_at" timestamp with time zone,
	CONSTRAINT "staff_profiles_institution_id_user_id_pk" PRIMARY KEY("institution_id","user_id"),
	CONSTRAINT "staff_profiles_tenant_employee_key" UNIQUE("institution_id","employee_id")
);
--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "admission_no" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "date_of_birth" date;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "emergency_name" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "emergency_phone" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_admission_key" UNIQUE("institution_id","admission_no");--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_gender" CHECK ("students"."gender" is null or "students"."gender" in ('male', 'female', 'other'));--> statement-breakpoint
SELECT enable_tenant_rls('staff_profiles');
