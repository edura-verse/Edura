CREATE TABLE "game_items" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"level_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" jsonb NOT NULL,
	"source_text" text,
	"origin" text DEFAULT 'extracted' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "game_items_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "game_items_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "game_items_kind" CHECK ("game_items"."kind" in ('pair', 'gap', 'group', 'sequence', 'word')),
	CONSTRAINT "game_items_origin" CHECK ("game_items"."origin" in ('extracted', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "game_level_progress" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"level_id" uuid NOT NULL,
	"best_percent" integer DEFAULT 0 NOT NULL,
	"cleared_at" timestamp with time zone,
	"needs_practice" boolean DEFAULT false NOT NULL,
	CONSTRAINT "game_level_progress_student_user_id_level_id_pk" PRIMARY KEY("student_user_id","level_id"),
	CONSTRAINT "game_level_progress_best" CHECK ("game_level_progress"."best_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "game_levels" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"topic_id" uuid NOT NULL,
	"title" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "game_levels_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "game_levels_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "game_levels_title" CHECK (length("game_levels"."title") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "game_plays" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"level_id" uuid,
	"game" text NOT NULL,
	"seed" integer NOT NULL,
	"rounds" jsonb NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"score" integer,
	"total" integer,
	"percent" integer,
	"per_level" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "game_plays_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "game_plays_done" CHECK (("game_plays"."completed_at" is null) = ("game_plays"."percent" is null) and ("game_plays"."percent" is null or "game_plays"."percent" between 0 and 100))
);
--> statement-breakpoint
CREATE TABLE "game_topics" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"title" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_name" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_topics_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "game_topics_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "game_topics_status" CHECK ("game_topics"."status" in ('draft', 'published', 'archived')),
	CONSTRAINT "game_topics_title" CHECK (length("game_topics"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "game_items" ADD CONSTRAINT "game_items_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_items" ADD CONSTRAINT "game_items_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_items" ADD CONSTRAINT "game_items_institution_id_level_id_game_levels_institution_id_id_fk" FOREIGN KEY ("institution_id","level_id") REFERENCES "public"."game_levels"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_level_progress" ADD CONSTRAINT "game_level_progress_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_level_progress" ADD CONSTRAINT "game_level_progress_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_level_progress" ADD CONSTRAINT "game_level_progress_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_level_progress" ADD CONSTRAINT "game_level_progress_institution_id_level_id_game_levels_institution_id_id_fk" FOREIGN KEY ("institution_id","level_id") REFERENCES "public"."game_levels"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_levels" ADD CONSTRAINT "game_levels_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_levels" ADD CONSTRAINT "game_levels_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_levels" ADD CONSTRAINT "game_levels_institution_id_topic_id_game_topics_institution_id_id_fk" FOREIGN KEY ("institution_id","topic_id") REFERENCES "public"."game_topics"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_plays" ADD CONSTRAINT "game_plays_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_plays" ADD CONSTRAINT "game_plays_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_plays" ADD CONSTRAINT "game_plays_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_plays" ADD CONSTRAINT "game_plays_institution_id_topic_id_game_topics_institution_id_id_fk" FOREIGN KEY ("institution_id","topic_id") REFERENCES "public"."game_topics"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_plays" ADD CONSTRAINT "game_plays_institution_id_level_id_game_levels_institution_id_id_fk" FOREIGN KEY ("institution_id","level_id") REFERENCES "public"."game_levels"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_topics" ADD CONSTRAINT "game_topics_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_topics" ADD CONSTRAINT "game_topics_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_topics" ADD CONSTRAINT "game_topics_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_topics" ADD CONSTRAINT "game_topics_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_items_level_idx" ON "game_items" USING btree ("level_id","position");--> statement-breakpoint
CREATE INDEX "game_levels_topic_idx" ON "game_levels" USING btree ("topic_id","position");--> statement-breakpoint
CREATE INDEX "game_plays_student_idx" ON "game_plays" USING btree ("student_user_id","topic_id");--> statement-breakpoint
CREATE INDEX "game_topics_course_idx" ON "game_topics" USING btree ("course_id","position");--> statement-breakpoint
-- Play & Learn games: topics, levels and items made from a teacher's course file, and students'
-- plays and level progress. Campus-owned tenant tables.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['game_topics', 'game_levels', 'game_items', 'game_plays', 'game_level_progress']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['game_topics', 'game_levels', 'game_items', 'game_plays', 'game_level_progress']) AS t;
