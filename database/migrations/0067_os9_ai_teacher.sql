CREATE TABLE "ai_generations" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"inputs" jsonb NOT NULL,
	"output" jsonb,
	"error_code" text,
	"error_message" text,
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"idempotency_key" uuid,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_generations_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "ai_generations_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "ai_generations_idem_key" UNIQUE("institution_id","idempotency_key"),
	CONSTRAINT "ai_generations_status" CHECK ("ai_generations"."status" in ('queued', 'running', 'done', 'failed')),
	CONSTRAINT "ai_generations_kind" CHECK (length("ai_generations"."kind") between 1 and 30),
	CONSTRAINT "ai_generations_title" CHECK (length("ai_generations"."title") between 1 and 200),
	CONSTRAINT "ai_generations_done_has_output" CHECK ("ai_generations"."status" <> 'done' or "ai_generations"."output" is not null)
);
--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"institution_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"monthly_quota" integer,
	"disabled_roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_settings_institution_id_pk" PRIMARY KEY("institution_id"),
	CONSTRAINT "ai_settings_quota" CHECK ("ai_settings"."monthly_quota" is null or "ai_settings"."monthly_quota" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_templates" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_templates_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "ai_templates_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "ai_templates_name" CHECK (length("ai_templates"."name") between 1 and 100),
	CONSTRAINT "ai_templates_kind" CHECK (length("ai_templates"."kind") between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "ai_usage_tenant" (
	"institution_id" uuid NOT NULL,
	"day" date NOT NULL,
	"feature" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"cache_hits" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"blocked" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_tenant_institution_id_day_feature_pk" PRIMARY KEY("institution_id","day","feature")
);
--> statement-breakpoint
ALTER TABLE "question_bank" ADD COLUMN "difficulty" text;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "setter_user_id" uuid;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "paper_status" text;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "paper" jsonb;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "paper_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_institution_id_owner_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","owner_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_templates" ADD CONSTRAINT "ai_templates_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_templates" ADD CONSTRAINT "ai_templates_institution_id_owner_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","owner_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_tenant" ADD CONSTRAINT "ai_usage_tenant_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_generations_owner_idx" ON "ai_generations" USING btree ("owner_user_id","created_at");--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_setter_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","setter_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_difficulty" CHECK ("question_bank"."difficulty" is null or "question_bank"."difficulty" in ('easy', 'medium', 'hard'));--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_paper_status" CHECK (("exam_papers"."setter_user_id" is null and "exam_papers"."paper_status" is null) or ("exam_papers"."setter_user_id" is not null and "exam_papers"."paper_status" in ('draft', 'submitted', 'returned', 'approved')));
--> statement-breakpoint
-- Stage 9 (AI teacher suite): every new table is a tenant table; generations are also campus-owned.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['ai_usage_tenant', 'ai_settings', 'ai_templates', 'ai_generations']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls('ai_generations'::regclass, false);
--> statement-breakpoint
-- Plan gate (decision D1): the AI teacher suite is an Enterprise feature.
UPDATE plans SET features = array_append(features, 'ai_teacher')
  WHERE key = 'enterprise' AND NOT ('ai_teacher' = ANY (features));
--> statement-breakpoint
-- New permission ai:use (teachers and administrators) and papers:review (re-landed exam papers, Owner and
-- administrators). role_permissions FORCE row-level security, so the backfill sets the tenant per
-- institution (the 0016/0017 trap).
DO $do$
DECLARE
  i record;
BEGIN
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, p FROM roles, unnest(ARRAY['papers:review', 'ai:use']) AS p
      WHERE institution_id = i.id AND key IN ('owner', 'administrator', 'campus_admin', 'institute_admin')
      ON CONFLICT DO NOTHING;
    INSERT INTO role_permissions (institution_id, role_id, permission_key)
      SELECT institution_id, id, 'ai:use' FROM roles
      WHERE institution_id = i.id AND key = 'teacher'
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$do$;
