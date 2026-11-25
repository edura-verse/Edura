-- Inbox (spec docs/superpowers/specs/2026-11-25-inbox-messaging-design.md §6).
-- 1. The chat record is permanent: the application may add messages but never change or remove one.
REVOKE UPDATE, DELETE ON dm_threads, dm_messages FROM app_runtime;
--> statement-breakpoint
-- 2. Participants still are the only people who can WRITE. READING is also allowed inside a request
-- where the server switched on review mode (app.dm_review), which only the super admin's review
-- endpoints do after checking settings:manage. Tenant isolation still applies on top.
DROP POLICY dm_participant ON dm_threads;
--> statement-breakpoint
DROP POLICY dm_participant ON dm_messages;
--> statement-breakpoint
CREATE POLICY dm_participant_read ON dm_threads AS RESTRICTIVE FOR SELECT TO app_runtime
  USING (nullif(current_setting('app.user_id', true), '')::uuid IN (user_a, user_b)
    OR current_setting('app.dm_review', true) = 'on');
--> statement-breakpoint
CREATE POLICY dm_participant_write ON dm_threads AS RESTRICTIVE FOR INSERT TO app_runtime
  WITH CHECK (nullif(current_setting('app.user_id', true), '')::uuid IN (user_a, user_b));
--> statement-breakpoint
CREATE POLICY dm_participant_read ON dm_messages AS RESTRICTIVE FOR SELECT TO app_runtime
  USING (current_setting('app.dm_review', true) = 'on'
    OR EXISTS (SELECT 1 FROM dm_threads t WHERE t.id = dm_messages.thread_id
      AND nullif(current_setting('app.user_id', true), '')::uuid IN (t.user_a, t.user_b)));
--> statement-breakpoint
CREATE POLICY dm_participant_write ON dm_messages AS RESTRICTIVE FOR INSERT TO app_runtime
  WITH CHECK (sender_user_id = nullif(current_setting('app.user_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM dm_threads t WHERE t.id = dm_messages.thread_id
      AND nullif(current_setting('app.user_id', true), '')::uuid IN (t.user_a, t.user_b)));
