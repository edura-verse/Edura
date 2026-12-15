import { sql } from 'drizzle-orm';
import type { Tx } from '../db/db.js';
import { AppError, invalid } from '../errors/app-error.js';
import { once } from '../http/idempotency.js';
import { jobHandler } from './registry.js';

export interface EnqueueInput {
  /** A registered job kind. */
  kind: string;
  payload?: unknown;
  /** Default: now. */
  runAt?: Date;
  /**
   * Makes the enqueue safe to repeat: the same key in the same institution gives back the first job
   * instead of a second one ("send-campaign:<id>", "fee-reminder:2026-12-13").
   */
  idempotencyKey?: string;
  /** Overrides the kind's maxAttempts (1 to 10). */
  maxAttempts?: number;
}

export interface JobOwner {
  institutionId: string;
  /** Recorded as the actor the job runs as (audit rows written by the handler). */
  userId?: string | null;
  /** Default: the campus of the session, or none at organization level. */
  campusId?: string | null;
}

/**
 * Queues a job in the CALLER'S transaction, so it exists if and only if the change that asked for
 * it was committed. Returns `replayed: true` when the idempotency key was already used.
 */
export async function enqueueJob(
  tx: Tx,
  owner: JobOwner,
  input: EnqueueInput,
): Promise<{ id: string; replayed: boolean }> {
  const reg = jobHandler(input.kind);
  if (!reg) throw new AppError('JOB_KIND_UNKNOWN');
  let payload: unknown = input.payload ?? {};
  if (reg.options.payload) {
    const p = (reg.options.payload as import('zod').ZodType).safeParse(payload);
    if (!p.success)
      throw invalid(`payload.${p.error.issues[0]?.path.join('.') ?? ''}`, 'is not valid');
    payload = p.data;
  }
  const max = input.maxAttempts ?? reg.options.maxAttempts ?? 6;
  if (!(Number.isInteger(max) && max >= 1 && max <= 10))
    throw invalid('maxAttempts', 'must be 1 to 10');
  const key = input.idempotencyKey ?? null;
  const { row, replayed } = await once<{ id: string }>(
    async () =>
      (
        await tx.execute<{ id: string }>(sql`
          insert into jobs (institution_id, campus_id, kind, payload, run_at, max_attempts, idempotency_key, actor_user_id)
          values (${owner.institutionId},
            coalesce(${owner.campusId ?? null}::uuid, nullif(current_setting('app.campus_id', true), '')::uuid),
            ${input.kind}, ${JSON.stringify(payload)}::jsonb, ${(input.runAt ?? new Date()).toISOString()}::timestamptz,
            ${max}, ${key}, ${owner.userId ?? null})
          on conflict (institution_id, idempotency_key) do nothing returning id`)
      ).rows[0],
    async () =>
      (await tx.execute<{ id: string }>(sql`select id from jobs where idempotency_key = ${key}`))
        .rows[0] as {
        id: string;
      },
  );
  return { id: row.id, replayed };
}
