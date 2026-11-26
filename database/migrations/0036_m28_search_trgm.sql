-- Fast "contains" search (ILIKE '%words%') on the fields people search by: names in the inbox,
-- message text in the super admin's review, library titles/authors and the question bank.
-- pg_trgm is a trusted extension, so the migrator (CREATE on this database) may add it.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_display_name_trgm" ON "users" USING gin ("display_name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dm_messages_body_trgm" ON "dm_messages" USING gin ("body" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "books_title_trgm" ON "books" USING gin ("title" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "books_author_trgm" ON "books" USING gin ("author" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "question_bank_prompt_trgm" ON "question_bank" USING gin ("prompt" gin_trgm_ops);
