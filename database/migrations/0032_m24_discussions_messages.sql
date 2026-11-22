CREATE TABLE "channel_reads" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_reads_channel_id_user_id_pk" PRIMARY KEY("channel_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "discussion_channels" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discussion_channels_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "discussion_channels_tenant_id_key" UNIQUE("institution_id","id")
);
--> statement-breakpoint
CREATE TABLE "discussion_posts" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"channel_id" uuid NOT NULL,
	"parent_id" uuid,
	"author_user_id" uuid NOT NULL,
	"title" text,
	"body" text NOT NULL,
	"accepted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discussion_posts_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "discussion_posts_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "discussion_posts_shape" CHECK (("discussion_posts"."parent_id" is null and "discussion_posts"."title" is not null) or ("discussion_posts"."parent_id" is not null and "discussion_posts"."title" is null)),
	CONSTRAINT "discussion_posts_accepted" CHECK (not "discussion_posts"."accepted" or "discussion_posts"."parent_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "discussion_reactions" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"post_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discussion_reactions_post_id_user_id_kind_pk" PRIMARY KEY("post_id","user_id","kind"),
	CONSTRAINT "discussion_reactions_kind" CHECK ("discussion_reactions"."kind" in ('like', 'helpful'))
);
--> statement-breakpoint
CREATE TABLE "dm_messages" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"thread_id" uuid NOT NULL,
	"sender_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dm_messages_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "dm_messages_body" CHECK (length(btrim("dm_messages"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "dm_reads" (
	"institution_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dm_reads_thread_id_user_id_pk" PRIMARY KEY("thread_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "dm_threads" (
	"institution_id" uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"user_a" uuid NOT NULL,
	"user_b" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dm_threads_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "dm_threads_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "dm_threads_pair" UNIQUE("institution_id","user_a","user_b"),
	CONSTRAINT "dm_threads_order" CHECK ("dm_threads"."user_a" < "dm_threads"."user_b")
);
--> statement-breakpoint
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_institution_id_channel_id_discussion_channels_institution_id_id_fk" FOREIGN KEY ("institution_id","channel_id") REFERENCES "public"."discussion_channels"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_reads" ADD CONSTRAINT "channel_reads_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_channels" ADD CONSTRAINT "discussion_channels_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_channels" ADD CONSTRAINT "discussion_channels_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_channels" ADD CONSTRAINT "discussion_channels_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_channels" ADD CONSTRAINT "discussion_channels_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_institution_id_channel_id_discussion_channels_institution_id_id_fk" FOREIGN KEY ("institution_id","channel_id") REFERENCES "public"."discussion_channels"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_institution_id_parent_id_discussion_posts_institution_id_id_fk" FOREIGN KEY ("institution_id","parent_id") REFERENCES "public"."discussion_posts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_institution_id_author_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","author_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_reactions" ADD CONSTRAINT "discussion_reactions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_reactions" ADD CONSTRAINT "discussion_reactions_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_reactions" ADD CONSTRAINT "discussion_reactions_institution_id_post_id_discussion_posts_institution_id_id_fk" FOREIGN KEY ("institution_id","post_id") REFERENCES "public"."discussion_posts"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_reactions" ADD CONSTRAINT "discussion_reactions_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_institution_id_thread_id_dm_threads_institution_id_id_fk" FOREIGN KEY ("institution_id","thread_id") REFERENCES "public"."dm_threads"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_institution_id_sender_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","sender_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_reads" ADD CONSTRAINT "dm_reads_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_reads" ADD CONSTRAINT "dm_reads_institution_id_thread_id_dm_threads_institution_id_id_fk" FOREIGN KEY ("institution_id","thread_id") REFERENCES "public"."dm_threads"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_reads" ADD CONSTRAINT "dm_reads_institution_id_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_threads" ADD CONSTRAINT "dm_threads_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_threads" ADD CONSTRAINT "dm_threads_institution_id_user_a_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_a") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_threads" ADD CONSTRAINT "dm_threads_institution_id_user_b_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","user_b") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discussion_channels_course_idx" ON "discussion_channels" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "discussion_posts_channel_idx" ON "discussion_posts" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE INDEX "discussion_posts_parent_idx" ON "discussion_posts" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "dm_messages_thread_idx" ON "dm_messages" USING btree ("thread_id","created_at");--> statement-breakpoint
-- Discussions: tenant tables owned by a campus (a course's discussion stays in the course's campus).
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['discussion_channels', 'discussion_posts',
  'discussion_reactions', 'channel_reads']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['discussion_channels', 'discussion_posts',
  'discussion_reactions', 'channel_reads']) AS t;
--> statement-breakpoint
-- Direct messages: organization tables (a conversation can span campuses) with a second rule that
-- makes every row visible only to its participants. RESTRICTIVE + TO app_runtime: it only narrows
-- tenant_isolation, so no query run as the application can read or write someone else's messages.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['dm_threads', 'dm_messages', 'dm_reads']) AS t;
--> statement-breakpoint
CREATE POLICY dm_participant ON dm_threads AS RESTRICTIVE FOR ALL TO app_runtime
  USING (nullif(current_setting('app.user_id', true), '')::uuid IN (user_a, user_b))
  WITH CHECK (nullif(current_setting('app.user_id', true), '')::uuid IN (user_a, user_b));
--> statement-breakpoint
CREATE POLICY dm_participant ON dm_messages AS RESTRICTIVE FOR ALL TO app_runtime
  USING (EXISTS (SELECT 1 FROM dm_threads t WHERE t.id = dm_messages.thread_id
    AND nullif(current_setting('app.user_id', true), '')::uuid IN (t.user_a, t.user_b)))
  WITH CHECK (sender_user_id = nullif(current_setting('app.user_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM dm_threads t WHERE t.id = dm_messages.thread_id
      AND nullif(current_setting('app.user_id', true), '')::uuid IN (t.user_a, t.user_b)));
--> statement-breakpoint
CREATE POLICY dm_participant ON dm_reads AS RESTRICTIVE FOR ALL TO app_runtime
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
