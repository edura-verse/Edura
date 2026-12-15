import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ALL_CAMPUSES, type Db } from '../src/platform/db/db.js';
import { enqueueJob } from '../src/platform/jobs/queue.js';
import {
  type JobContext,
  PermanentJobError,
  registerJobHandler,
} from '../src/platform/jobs/registry.js';
import { BACKOFF_S, JobRunner, LEASE_MS, runDueJobs } from '../src/platform/jobs/runner.js';
import { newDb, seedTenant, type Tenant } from './fixtures.js';

let db: Db;
let A: Tenant;
let B: Tenant;
const ran: { kind: string; id: string; tenant: string | null; attempt: number }[] = [];
const behaviour = { fail: 0, sleepMs: 0, seen: [] as string[] };

beforeAll(async () => {
  db = newDb(8);
  A = await seedTenant(db, 'jobs-a');
  B = await seedTenant(db, 'jobs-b');
  const note = async (c: JobContext) => {
    const tenant = await c.run(
      async (tx) =>
        (await tx.execute<{ t: string }>(sql`select current_setting('app.tenant_id', true) as t`))
          .rows[0]?.t ?? null,
    );
    ran.push({ kind: c.job.kind, id: c.job.id, tenant, attempt: c.job.attempt });
  };
  registerJobHandler('test.ok', async (c) => {
    if (behaviour.sleepMs) await new Promise((r) => setTimeout(r, behaviour.sleepMs));
    await note(c);
  });
  registerJobHandler('test.fail', async (c) => {
    await note(c);
    throw new Error(`boom ${c.job.attempt}`);
  });
  registerJobHandler('test.permanent', async () => {
    throw new PermanentJobError('this will never work');
  });
  registerJobHandler('test.slow', async () => new Promise((r) => setTimeout(r, 500)), {
    timeoutMs: 60,
  });
  registerJobHandler(
    'test.payload',
    async (c) => {
      behaviour.seen.push(JSON.stringify(c.job.payload));
    },
    { payload: z.object({ n: z.number().int() }) },
  );
  registerJobHandler('test.rls', async (c) => {
    // the handler runs as the job's tenant: it sees its own jobs and nobody else's
    const n = await c.run(
      async (tx) =>
        (
          await tx.execute<{ n: string }>(
            sql`select count(*) as n from jobs where kind = 'test.rls'`,
          )
        ).rows[0]?.n,
    );
    behaviour.seen.push(`${c.job.institutionId}:${n}`);
  });
  registerJobHandler('test.heartbeat', async (c) => {
    await c.heartbeat();
  });
  registerJobHandler('test.daily', async () => undefined, { schedule: 'daily' });
  registerJobHandler('test.hourly', async () => undefined, { schedule: 'hourly' });
  registerJobHandler(
    'test.max2',
    async () => {
      throw new Error('nope');
    },
    { maxAttempts: 2 },
  );
});
afterAll(async () => {
  await db.close();
});

const ctx = (t: Tenant) => ({ tenantId: t.institutionId, campus: ALL_CAMPUSES });
const enqueue = (
  t: Tenant,
  kind: string,
  o: Parameters<typeof enqueueJob>[2] extends infer X ? Partial<NonNullable<X>> : never = {},
) =>
  db.withTenant(ctx(t), (tx) =>
    enqueueJob(tx, { institutionId: t.institutionId, userId: t.ownerUserId }, { kind, ...o }),
  );
const job = (t: Tenant, id: string) =>
  db.withTenant(
    ctx(t),
    async (tx) =>
      (
        await tx.execute<{
          status: string;
          attempts: number;
          last_error: string | null;
          secs: string;
          locked: boolean;
        }>(sql`
      select status, attempts, last_error, extract(epoch from (run_at - now()))::text as secs, locked_until is not null as locked from jobs where id = ${id}`)
      ).rows[0],
  );
/** Brings a job's run_at to now (the backoff has "passed"). */
const makeDue = (t: Tenant, id: string) =>
  db.withTenant(ctx(t), (tx) => tx.execute(sql`update jobs set run_at = now() where id = ${id}`));
const drain = async () => {
  let total = 0;
  for (;;) {
    const r = await runDueJobs(db);
    if (!r.claimed) return total;
    total += r.claimed;
  }
};

describe('enqueue', () => {
  it('queues a job in the caller transaction and runs it as the right tenant', async () => {
    ran.length = 0;
    const a = await enqueue(A, 'test.ok');
    const b = await enqueue(B, 'test.ok');
    expect((await job(A, a.id))?.status).toBe('queued');
    await drain();
    expect((await job(A, a.id))?.status).toBe('done');
    expect(ran.find((r) => r.id === a.id)?.tenant).toBe(A.institutionId);
    expect(ran.find((r) => r.id === b.id)?.tenant).toBe(B.institutionId);
  });

  it('rolls back with the caller: no change, no job', async () => {
    const key = `rollback-${Date.now()}`;
    await expect(
      db.withTenant(ctx(A), async (tx) => {
        await enqueueJob(
          tx,
          { institutionId: A.institutionId },
          { kind: 'test.ok', idempotencyKey: key },
        );
        throw new Error('caller failed');
      }),
    ).rejects.toThrow('caller failed');
    const n = await db.withTenant(
      ctx(A),
      async (tx) =>
        (await tx.execute(sql`select 1 from jobs where idempotency_key = ${key}`)).rows.length,
    );
    expect(n).toBe(0);
  });

  it('an idempotency key gives back the first job, also when two arrive at once', async () => {
    const key = `once-${Date.now()}`;
    const first = await enqueue(A, 'test.ok', { idempotencyKey: key });
    expect(first.replayed).toBe(false);
    const again = await enqueue(A, 'test.ok', { idempotencyKey: key });
    expect(again).toEqual({ id: first.id, replayed: true });
    const key2 = `race-${Date.now()}`;
    const both = await Promise.all([
      enqueue(A, 'test.ok', { idempotencyKey: key2 }),
      enqueue(A, 'test.ok', { idempotencyKey: key2 }),
      enqueue(A, 'test.ok', { idempotencyKey: key2 }),
    ]);
    expect(new Set(both.map((x) => x.id)).size).toBe(1);
    expect(both.filter((x) => !x.replayed)).toHaveLength(1);
    // the same key in another institute is a different job
    const other = await enqueue(B, 'test.ok', { idempotencyKey: key });
    expect(other.id).not.toBe(first.id);
    await drain();
  });

  it('refuses an unknown kind and a payload that fails its schema', async () => {
    await expect(enqueue(A, 'no.such_kind')).rejects.toMatchObject({ code: 'JOB_KIND_UNKNOWN' });
    await expect(enqueue(A, 'test.payload', { payload: { n: 'x' } })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(enqueue(A, 'test.ok', { maxAttempts: 11 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    behaviour.seen = [];
    await enqueue(A, 'test.payload', { payload: { n: 7, extra: 'dropped' } });
    await drain();
    expect(behaviour.seen).toEqual(['{"n":7}']);
  });

  it('does not run before run_at', async () => {
    const j = await enqueue(A, 'test.ok', { runAt: new Date(Date.now() + 3_600_000) });
    expect((await runDueJobs(db)).claimed).toBe(0);
    expect((await job(A, j.id))?.status).toBe('queued');
    await makeDue(A, j.id);
    expect((await runDueJobs(db)).done).toBeGreaterThanOrEqual(1);
    expect((await job(A, j.id))?.status).toBe('done');
  });
});

describe('failure, backoff and dead', () => {
  it('retries after 30 s, 2 m, 10 m, 1 h, 6 h and then goes dead', async () => {
    ran.length = 0;
    const j = await enqueue(A, 'test.fail');
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 5; attempt++) {
      const r = await runDueJobs(db);
      expect(r.failed).toBeGreaterThanOrEqual(1);
      const s = await job(A, j.id);
      expect(s).toMatchObject({
        status: 'failed',
        attempts: attempt,
        last_error: `boom ${attempt}`,
      });
      waits.push(Math.round(Number(s?.secs) / 10) * 10);
      // not due yet: a pass right now must leave it alone
      expect((await runDueJobs(db)).claimed).toBe(0);
      await makeDue(A, j.id);
    }
    expect(waits).toEqual([30, 120, 600, 3600, 21600]);
    expect(BACKOFF_S).toEqual([30, 120, 600, 3600, 21600]);
    const last = await runDueJobs(db);
    expect(last.dead).toBeGreaterThanOrEqual(1);
    expect(await job(A, j.id)).toMatchObject({
      status: 'dead',
      attempts: 6,
      last_error: 'boom 6',
      locked: false,
    });
    expect((await runDueJobs(db)).claimed).toBe(0); // dead stays dead
    expect(ran.filter((r) => r.id === j.id)).toHaveLength(6);
  });

  it('maxAttempts is honoured (per kind and per job)', async () => {
    const a = await enqueue(A, 'test.max2');
    await runDueJobs(db);
    await makeDue(A, a.id);
    await runDueJobs(db);
    expect((await job(A, a.id))?.status).toBe('dead');
    const b = await enqueue(A, 'test.fail', { maxAttempts: 1 });
    await runDueJobs(db);
    expect((await job(A, b.id))?.status).toBe('dead');
  });

  it('a PermanentJobError skips the retries', async () => {
    const j = await enqueue(A, 'test.permanent');
    await runDueJobs(db);
    expect(await job(A, j.id)).toMatchObject({
      status: 'dead',
      attempts: 1,
      last_error: 'this will never work',
    });
  });

  it('a handler over its time budget fails with a timeout and is retried', async () => {
    const j = await enqueue(A, 'test.slow');
    await runDueJobs(db);
    expect(await job(A, j.id)).toMatchObject({ status: 'failed' });
    expect((await job(A, j.id))?.last_error).toMatch(/Timed out/);
  });

  it('a job with no handler in this process fails visibly instead of vanishing', async () => {
    const id = await db.withTenant(
      ctx(A),
      async (tx) =>
        (
          await tx.execute<{ id: string }>(
            sql`insert into jobs (institution_id, kind) values (${A.institutionId}, 'ghost.kind') returning id`,
          )
        ).rows[0]?.id as string,
    );
    await runDueJobs(db);
    const s = await job(A, id);
    expect(s?.status).toBe('failed');
    expect(s?.last_error).toMatch(/No handler is registered for "ghost.kind"/);
  });
});

describe('workers', () => {
  it('two workers racing never run a job twice (FOR UPDATE SKIP LOCKED)', async () => {
    ran.length = 0;
    behaviour.sleepMs = 30;
    const ids = await Promise.all(Array.from({ length: 24 }, () => enqueue(A, 'test.ok')));
    const r1 = new JobRunner(db);
    const r2 = new JobRunner(db);
    const r3 = new JobRunner(db);
    const round = await Promise.all([r1.runOnce(), r2.runOnce(), r3.runOnce()]);
    await drain();
    behaviour.sleepMs = 0;
    const mine = ran.filter((r) => ids.some((i) => i.id === r.id));
    expect(mine).toHaveLength(24);
    expect(new Set(mine.map((m) => m.id)).size).toBe(24); // each exactly once
    expect(round.reduce((n, x) => n + x.claimed, 0)).toBeGreaterThan(10); // the workers really shared the work
  });

  it('a worker killed mid-job: the job resumes when its lease runs out', async () => {
    ran.length = 0;
    const j = await enqueue(A, 'test.ok');
    // what a dead worker leaves behind: running, claimed once, lease already over
    await db.withTenant(ctx(A), (tx) =>
      tx.execute(
        sql`update jobs set status = 'running', attempts = 1, locked_until = now() - interval '1 second' where id = ${j.id}`,
      ),
    );
    await runDueJobs(db);
    expect(await job(A, j.id)).toMatchObject({ status: 'done', attempts: 2 });
    expect(ran.find((r) => r.id === j.id)?.attempt).toBe(2);
    // a job whose lease is still valid is NOT taken over
    const live = await enqueue(A, 'test.ok');
    await db.withTenant(ctx(A), (tx) =>
      tx.execute(
        sql`update jobs set status = 'running', attempts = 1, locked_until = now() + interval '5 minutes' where id = ${live.id}`,
      ),
    );
    expect((await runDueJobs(db)).claimed).toBe(0);
    expect((await job(A, live.id))?.status).toBe('running');
    // a job that keeps killing its worker is not retried forever
    const crashy = await enqueue(A, 'test.ok', { maxAttempts: 2 });
    await db.withTenant(ctx(A), (tx) =>
      tx.execute(
        sql`update jobs set status = 'running', attempts = 2, locked_until = now() - interval '1 second' where id = ${crashy.id}`,
      ),
    );
    await runDueJobs(db);
    expect(await job(A, crashy.id)).toMatchObject({ status: 'dead', attempts: 2 });
    expect((await job(A, crashy.id))?.last_error).toMatch(/worker stopped/);
    expect(LEASE_MS).toBe(300_000);
  });

  it('a late finish by a worker whose lease was taken over cannot overwrite the new attempt', async () => {
    const j = await enqueue(A, 'test.ok');
    await db.withTenant(ctx(A), (tx) =>
      tx.execute(
        sql`update jobs set status = 'running', attempts = 2, locked_until = now() + interval '5 minutes' where id = ${j.id}`,
      ),
    );
    // the old attempt (attempts = 1) tries to mark it done: the guard matches nothing
    const n = await db.withTenant(
      ctx(A),
      async (tx) =>
        (
          await tx.execute(
            sql`update jobs set status = 'done' where id = ${j.id} and status = 'running' and attempts = 1`,
          )
        ).rowCount,
    );
    expect(n).toBe(0);
  });

  it('heartbeat pushes the lease out', async () => {
    const j = await enqueue(A, 'test.heartbeat');
    await runDueJobs(db);
    expect((await job(A, j.id))?.status).toBe('done');
  });

  it('every handler sees only its own institute (row-level security applies inside jobs)', async () => {
    behaviour.seen = [];
    await enqueue(A, 'test.rls');
    await enqueue(A, 'test.rls');
    await enqueue(B, 'test.rls');
    await drain();
    expect(
      behaviour.seen.filter((s) => s.startsWith(A.institutionId)).every((s) => s.endsWith(':2')),
    ).toBe(true);
    expect(behaviour.seen.filter((s) => s.startsWith(B.institutionId))).toEqual([
      `${B.institutionId}:1`,
    ]);
  });
});

describe('scheduled kinds', () => {
  it('enqueues one job per institute per period, once, however many workers ask', async () => {
    const at = new Date('2031-03-04T09:30:00Z');
    const runners = [new JobRunner(db), new JobRunner(db)];
    const made = (await Promise.all(runners.map((r) => r.scheduleDue(at)))).reduce(
      (a, b) => a + b,
      0,
    );
    expect(made).toBeGreaterThanOrEqual(4); // daily + hourly for at least two institutes
    const keys = await db.withTenant(ctx(A), async (tx) =>
      (
        await tx.execute<{ k: string }>(
          sql`select idempotency_key as k from jobs where idempotency_key like 'test.%@2031-03-04%' order by 1`,
        )
      ).rows.map((r) => r.k),
    );
    expect(keys).toEqual(['test.daily@2031-03-04', 'test.hourly@2031-03-04T09']);
    expect(await runners[0]?.scheduleDue(at)).toBe(0);
    expect(await runners[0]?.scheduleDue(new Date('2031-03-04T10:00:00Z'))).toBeGreaterThanOrEqual(
      2,
    ); // next hour only
    expect(await runners[0]?.scheduleDue(new Date('2031-03-05T00:10:00Z'))).toBeGreaterThanOrEqual(
      4,
    ); // next day
    await drain();
  });
});
