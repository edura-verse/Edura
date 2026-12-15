import { sql } from 'drizzle-orm';
import { ALL_CAMPUSES, type Db, type TenantContext } from '../db/db.js';
import { enqueueJob } from './queue.js';
import {
  type JobContext,
  type JobInfo,
  jobHandler,
  jobKinds,
  PermanentJobError,
} from './registry.js';

/** Wait after failed attempt 1, 2, 3...; later failures wait the last value. Spec 4.4. */
export const BACKOFF_S = [30, 120, 600, 3600, 21_600];
/** A running job whose lease ran out (the worker died) is picked up again. */
export const LEASE_MS = 5 * 60_000;
const DEFAULT_TIMEOUT_MS = 4 * 60_000;
const BATCH = 10;

type Claimed = {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
  idempotency_key: string | null;
  campus_id: string | null;
  actor_user_id: string | null;
};

export interface PassResult {
  /** Jobs picked up this pass. */
  claimed: number;
  done: number;
  /** Failed, will retry after the backoff. */
  failed: number;
  dead: number;
}

const errorText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 500) || 'failed';

/**
 * Picks due jobs with FOR UPDATE SKIP LOCKED and runs their handlers (spec 4.4). It is the worker
 * process's loop (`worker.ts`), and the API runs it too when JOBS_WORKER=on. Any number of runners
 * may run at once: a job is claimed by exactly one of them.
 *
 * Delivery is at-least-once: a handler may run twice if its worker dies after the work but before
 * the job is marked done. Handlers must be safe to repeat (use `job.id` or the idempotency key).
 */
export class JobRunner {
  private lastScheduled = 0;

  constructor(private readonly db: Db) {}

  /** The worker's tick: enqueue scheduled jobs (at most every 5 minutes), then run what is due. */
  async tick(): Promise<PassResult> {
    if (Date.now() - this.lastScheduled > 5 * 60_000) {
      this.lastScheduled = Date.now();
      await this.scheduleDue();
    }
    return this.runOnce();
  }

  /** One pass over every institution that has a job due. Deterministic: tests call this (see runDueJobs). */
  async runOnce(): Promise<PassResult> {
    const total: PassResult = { claimed: 0, done: 0, failed: 0, dead: 0 };
    const due = (
      await this.db.global((tx) =>
        tx.execute<{ o_institution_id: string }>(sql`select * from jobs_due_institutions()`),
      )
    ).rows;
    for (const { o_institution_id: inst } of due) {
      const r = await this.forTenant(inst);
      total.claimed += r.claimed;
      total.done += r.done;
      total.failed += r.failed;
      total.dead += r.dead;
    }
    return total;
  }

  /** Enqueues this period's job of every `schedule`d kind for every institution (idempotent). */
  async scheduleDue(now = new Date()): Promise<number> {
    const kinds = jobKinds().filter((k) => k.options.schedule);
    if (!kinds.length) return 0;
    const ids = (
      await this.db.global((tx) =>
        tx.execute<{ id: string }>(sql`select * from jobs_institution_ids() as t(id)`),
      )
    ).rows;
    let n = 0;
    const iso = now.toISOString();
    for (const { id } of ids) {
      await this.db.withTenant({ tenantId: id, campus: ALL_CAMPUSES }, async (tx) => {
        for (const k of kinds) {
          const period = k.options.schedule === 'hourly' ? iso.slice(0, 13) : iso.slice(0, 10);
          const r = await enqueueJob(
            tx,
            { institutionId: id, campusId: null },
            { kind: k.kind, idempotencyKey: `${k.kind}@${period}` },
          );
          if (!r.replayed) n++;
        }
      });
    }
    return n;
  }

  private async forTenant(inst: string): Promise<PassResult> {
    const out: PassResult = { claimed: 0, done: 0, failed: 0, dead: 0 };
    const base = { tenantId: inst, campus: ALL_CAMPUSES };
    const batch = await this.db.withTenant(base, async (tx) => {
      // A job that keeps killing its worker must not be retried forever.
      await tx.execute(sql`
        update jobs set status = 'dead', locked_until = null, finished_at = now(),
          last_error = coalesce(last_error, 'The worker stopped while running this task, and no attempts are left')
        where status = 'running' and locked_until < now() and attempts >= max_attempts`);
      return (
        await tx.execute<Claimed>(sql`
          update jobs j set status = 'running', attempts = j.attempts + 1,
            locked_until = now() + make_interval(secs => ${LEASE_MS / 1000})
          from (select id from jobs
                where (status in ('queued', 'failed') and run_at <= now())
                   or (status = 'running' and locked_until < now())
                order by run_at, id limit ${BATCH} for update skip locked) c
          where j.id = c.id
          returning j.id, j.kind, j.payload, j.attempts, j.max_attempts, j.idempotency_key, j.campus_id, j.actor_user_id`)
      ).rows;
    });
    out.claimed = batch.length;
    for (const c of batch) {
      const r = await this.execute(inst, c);
      out[r]++;
    }
    return out;
  }

  private async execute(inst: string, c: Claimed): Promise<'done' | 'failed' | 'dead'> {
    const tenant: TenantContext = {
      tenantId: inst,
      actorUserId: c.actor_user_id ?? undefined,
      campus: ALL_CAMPUSES,
    };
    const reg = jobHandler(c.kind);
    let error: string | null = null;
    let permanent = false;
    if (!reg) {
      error = `No handler is registered for "${c.kind}" in this process`;
    } else {
      const timeoutMs = reg.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        let payload = c.payload;
        if (reg.options.payload)
          payload = (reg.options.payload as import('zod').ZodType).parse(payload);
        const job: JobInfo = {
          id: c.id,
          kind: c.kind,
          payload,
          attempt: c.attempts,
          maxAttempts: c.max_attempts,
          idempotencyKey: c.idempotency_key,
          institutionId: inst,
          campusId: c.campus_id,
          actorUserId: c.actor_user_id,
        };
        const ctx: JobContext = {
          job,
          db: this.db,
          tenant,
          signal,
          run: (fn) => this.db.withTenant(tenant, fn),
          heartbeat: async () => {
            await this.db.withTenant(tenant, (tx) =>
              tx.execute(sql`update jobs set locked_until = now() + make_interval(secs => ${LEASE_MS / 1000})
                where id = ${c.id} and status = 'running' and attempts = ${c.attempts}`),
            );
          },
        };
        const timeout = new Promise<never>((_, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new Error(`Timed out after ${timeoutMs / 1000}s`)),
            { once: true },
          ),
        );
        timeout.catch(() => undefined);
        await Promise.race([(reg.handler as (x: JobContext) => Promise<void>)(ctx), timeout]);
      } catch (e) {
        error = errorText(e);
        permanent = e instanceof PermanentJobError;
      }
    }
    // Written only if this attempt still owns the job (a lease that ran out may have been taken over).
    const mine = sql`id = ${c.id} and status = 'running' and attempts = ${c.attempts}`;
    if (!error) {
      await this.db.withTenant(tenant, (tx) =>
        tx.execute(
          sql`update jobs set status = 'done', locked_until = null, finished_at = now(), last_error = null where ${mine}`,
        ),
      );
      return 'done';
    }
    const dead = permanent || c.attempts >= c.max_attempts;
    const delay = BACKOFF_S[Math.min(c.attempts, BACKOFF_S.length) - 1] as number;
    await this.db.withTenant(tenant, (tx) =>
      tx.execute(
        dead
          ? sql`update jobs set status = 'dead', locked_until = null, finished_at = now(), last_error = ${error} where ${mine}`
          : sql`update jobs set status = 'failed', locked_until = null, last_error = ${error},
              run_at = now() + make_interval(secs => ${delay}) where ${mine}`,
      ),
    );
    return dead ? 'dead' : 'failed';
  }
}

/** For tests (and one-off scripts): one deterministic pass, no timers. */
export const runDueJobs = (db: Db): Promise<PassResult> => new JobRunner(db).runOnce();
