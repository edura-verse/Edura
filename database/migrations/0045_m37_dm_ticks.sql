ALTER TABLE "dm_reads" ADD COLUMN "last_delivered_at" timestamp with time zone DEFAULT 'epoch' NOT NULL;--> statement-breakpoint
-- Message ticks (WhatsApp style): both people in a conversation may now SEE each other's
-- delivered/read times in it; each person still writes only their own row.
DROP POLICY dm_participant ON dm_reads;
--> statement-breakpoint
CREATE POLICY dm_participant_see ON dm_reads AS RESTRICTIVE FOR SELECT TO app_runtime
  USING (EXISTS (SELECT 1 FROM dm_threads t WHERE t.id = dm_reads.thread_id
    AND nullif(current_setting('app.user_id', true), '')::uuid IN (t.user_a, t.user_b)));
--> statement-breakpoint
CREATE POLICY dm_participant_add ON dm_reads AS RESTRICTIVE FOR INSERT TO app_runtime
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY dm_participant_change ON dm_reads AS RESTRICTIVE FOR UPDATE TO app_runtime
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY dm_participant_remove ON dm_reads AS RESTRICTIVE FOR DELETE TO app_runtime
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
