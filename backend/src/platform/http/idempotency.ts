import { sql } from 'drizzle-orm';
import { z } from 'zod';

/**
 * Idempotency for every money-writing or message-sending POST (spec 4.2).
 *
 * The form makes a UUID when it opens and sends it as `idempotencyKey`. The table that stores the
 * row has `idempotency_key text` and `unique (institution_id, idempotency_key)`. A repeat (a
 * double click, a retry after a timeout, two tabs) must return the row the first request made.
 */
export const idempotencyKey = z.uuid();
/** For writes where the key is optional (old clients). New money writes should use `idempotencyKey`. */
export const idempotencyKeyOptional = idempotencyKey.optional();

/** Append this to the INSERT: a repeat inserts nothing instead of failing the transaction. */
export const ON_REPEAT_DO_NOTHING = sql`on conflict (institution_id, idempotency_key) do nothing`;

/**
 * `insert` runs `INSERT ... ${ON_REPEAT_DO_NOTHING} RETURNING ...` and gives the new row, or
 * undefined when the key was already used. `existing` then reads the first request's row.
 * Two requests with the same key at the same moment are safe: the second waits for the first to
 * commit (unique index), inserts nothing, and reads its row. The same key with different content
 * still returns the first row (the key names the action, not its payload).
 *
 * `replayed` is true for the repeat, so a caller can skip side effects (a notification, an audit row).
 */
export async function once<T>(
  insert: () => Promise<T | undefined>,
  existing: () => Promise<T>,
): Promise<{ row: T; replayed: boolean }> {
  const made = await insert();
  if (made !== undefined) return { row: made, replayed: false };
  return { row: await existing(), replayed: true };
}
