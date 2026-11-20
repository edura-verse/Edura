CREATE TABLE "content_nodes" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"parent_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"position" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"visible_from" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_nodes_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "content_nodes_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "content_nodes_kind" CHECK ("content_nodes"."kind" in ('chapter', 'section', 'lesson')),
	CONSTRAINT "content_nodes_status" CHECK ("content_nodes"."status" in ('draft', 'published')),
	CONSTRAINT "content_nodes_position" CHECK ("content_nodes"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "lesson_blocks" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"node_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"body" text,
	"caption" text,
	"file_id" uuid,
	"assessment_id" uuid,
	CONSTRAINT "lesson_blocks_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "lesson_blocks_shape" CHECK (("lesson_blocks"."kind" in ('text', 'link') and "lesson_blocks"."body" is not null)
        or ("lesson_blocks"."kind" in ('image', 'audio', 'pdf') and "lesson_blocks"."file_id" is not null)
        or ("lesson_blocks"."kind" = 'quiz' and "lesson_blocks"."assessment_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "lesson_progress" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"completed_at" timestamp with time zone,
	"seconds" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_progress_student_user_id_node_id_pk" PRIMARY KEY("student_user_id","node_id"),
	CONSTRAINT "lesson_progress_seconds" CHECK ("lesson_progress"."seconds" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pathway_certificates" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"pathway_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"serial" text NOT NULL,
	"grade_percent" numeric(5, 2),
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pathway_certificates_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "pathway_certificates_one" UNIQUE("pathway_id","student_user_id"),
	CONSTRAINT "pathway_certificates_serial" UNIQUE("serial")
);
--> statement-breakpoint
CREATE TABLE "pathway_courses" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"pathway_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "pathway_courses_pathway_id_course_id_pk" PRIMARY KEY("pathway_id","course_id")
);
--> statement-breakpoint
CREATE TABLE "pathway_resources" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"pathway_id" uuid NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"file_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pathway_resources_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "pathway_resources_one" CHECK (("pathway_resources"."url" is null) <> ("pathway_resources"."file_id" is null))
);
--> statement-breakpoint
CREATE TABLE "pathway_students" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"pathway_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"assigned_by" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pathway_students_pathway_id_student_user_id_pk" PRIMARY KEY("pathway_id","student_user_id")
);
--> statement-breakpoint
CREATE TABLE "pathways" (
	"institution_id" uuid NOT NULL,
	"campus_id" uuid DEFAULT nullif(current_setting('app.campus_id', true), '')::uuid NOT NULL,
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pathways_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "pathways_tenant_id_key" UNIQUE("institution_id","id"),
	CONSTRAINT "pathways_status" CHECK ("pathways"."status" in ('draft', 'published'))
);
--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "library_shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "content_nodes" ADD CONSTRAINT "content_nodes_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_nodes" ADD CONSTRAINT "content_nodes_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_nodes" ADD CONSTRAINT "content_nodes_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_nodes" ADD CONSTRAINT "content_nodes_institution_id_parent_id_content_nodes_institution_id_id_fk" FOREIGN KEY ("institution_id","parent_id") REFERENCES "public"."content_nodes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_blocks" ADD CONSTRAINT "lesson_blocks_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_blocks" ADD CONSTRAINT "lesson_blocks_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_blocks" ADD CONSTRAINT "lesson_blocks_institution_id_node_id_content_nodes_institution_id_id_fk" FOREIGN KEY ("institution_id","node_id") REFERENCES "public"."content_nodes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_blocks" ADD CONSTRAINT "lesson_blocks_institution_id_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_blocks" ADD CONSTRAINT "lesson_blocks_institution_id_assessment_id_assessments_institution_id_id_fk" FOREIGN KEY ("institution_id","assessment_id") REFERENCES "public"."assessments"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_institution_id_node_id_content_nodes_institution_id_id_fk" FOREIGN KEY ("institution_id","node_id") REFERENCES "public"."content_nodes"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_certificates" ADD CONSTRAINT "pathway_certificates_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_certificates" ADD CONSTRAINT "pathway_certificates_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_certificates" ADD CONSTRAINT "pathway_certificates_institution_id_pathway_id_pathways_institution_id_id_fk" FOREIGN KEY ("institution_id","pathway_id") REFERENCES "public"."pathways"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_certificates" ADD CONSTRAINT "pathway_certificates_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_courses" ADD CONSTRAINT "pathway_courses_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_courses" ADD CONSTRAINT "pathway_courses_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_courses" ADD CONSTRAINT "pathway_courses_institution_id_pathway_id_pathways_institution_id_id_fk" FOREIGN KEY ("institution_id","pathway_id") REFERENCES "public"."pathways"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_courses" ADD CONSTRAINT "pathway_courses_institution_id_course_id_courses_institution_id_id_fk" FOREIGN KEY ("institution_id","course_id") REFERENCES "public"."courses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_resources" ADD CONSTRAINT "pathway_resources_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_resources" ADD CONSTRAINT "pathway_resources_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_resources" ADD CONSTRAINT "pathway_resources_institution_id_pathway_id_pathways_institution_id_id_fk" FOREIGN KEY ("institution_id","pathway_id") REFERENCES "public"."pathways"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_resources" ADD CONSTRAINT "pathway_resources_institution_id_file_id_files_institution_id_id_fk" FOREIGN KEY ("institution_id","file_id") REFERENCES "public"."files"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_students" ADD CONSTRAINT "pathway_students_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_students" ADD CONSTRAINT "pathway_students_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_students" ADD CONSTRAINT "pathway_students_institution_id_pathway_id_pathways_institution_id_id_fk" FOREIGN KEY ("institution_id","pathway_id") REFERENCES "public"."pathways"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathway_students" ADD CONSTRAINT "pathway_students_institution_id_student_user_id_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","student_user_id") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathways" ADD CONSTRAINT "pathways_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathways" ADD CONSTRAINT "pathways_institution_id_campus_id_campuses_institution_id_id_fk" FOREIGN KEY ("institution_id","campus_id") REFERENCES "public"."campuses"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pathways" ADD CONSTRAINT "pathways_institution_id_created_by_memberships_institution_id_user_id_fk" FOREIGN KEY ("institution_id","created_by") REFERENCES "public"."memberships"("institution_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_nodes_course_idx" ON "content_nodes" USING btree ("course_id","parent_id","position");--> statement-breakpoint
CREATE INDEX "lesson_blocks_node_idx" ON "lesson_blocks" USING btree ("node_id","position");--> statement-breakpoint
CREATE INDEX "lesson_progress_node_idx" ON "lesson_progress" USING btree ("node_id");--> statement-breakpoint
-- A node is visible to students when it and every node above it is published and its
-- visible_from has passed. Runs as the caller, so row-level security still applies.
CREATE FUNCTION content_node_visible(nid uuid) RETURNS boolean LANGUAGE sql STABLE AS $fn$
  WITH RECURSIVE up AS (
    SELECT id, parent_id, status, visible_from FROM content_nodes WHERE id = nid
    UNION ALL
    SELECT n.id, n.parent_id, n.status, n.visible_from FROM content_nodes n JOIN up ON up.parent_id = n.id
  )
  SELECT count(*) > 0 AND bool_and(status = 'published' AND (visible_from IS NULL OR visible_from <= now())) FROM up
$fn$;
--> statement-breakpoint
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['content_nodes', 'lesson_blocks', 'lesson_progress',
  'pathways', 'pathway_courses', 'pathway_students', 'pathway_resources', 'pathway_certificates']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['content_nodes', 'lesson_blocks', 'lesson_progress',
  'pathways', 'pathway_courses', 'pathway_students', 'pathway_resources', 'pathway_certificates']) AS t;
