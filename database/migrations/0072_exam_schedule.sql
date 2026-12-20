ALTER TABLE "exam_papers" ADD COLUMN "start_time" text;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "duration_min" integer;--> statement-breakpoint
ALTER TABLE "exam_papers" ADD COLUMN "format" text;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "announced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "holidays" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "exams_batch_idx" ON "exams" USING btree ("batch_id");--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_start_time" CHECK ("exam_papers"."start_time" is null or "exam_papers"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_duration" CHECK ("exam_papers"."duration_min" is null or "exam_papers"."duration_min" between 5 and 600);--> statement-breakpoint
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_format" CHECK ("exam_papers"."format" is null or "exam_papers"."format" in ('written', 'oral', 'practical', 'mcq'));