import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../authz/actor.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { ALL_CAMPUSES, Db } from '../db/db.js';
import { iso, isoOrNull } from '../db/iso.js';
import { TenantService } from '../db/tenant-service.js';
import { AppError } from '../errors/app-error.js';
import {
  containsPattern,
  envelope,
  type ListParams,
  type ListSpec,
  limitOffset,
  orderBy,
} from '../http/list-query.js';
import { jobHandler } from './registry.js';
import { JobRunner } from './runner.js';

export const JOB_LIST: ListSpec = {
  sorts: {
    createdAt: 'j.created_at',
    runAt: 'j.run_at',
    kind: 'j.kind',
    status: 'j.status',
    attempts: 'j.attempts',
  },
  defaultSort: '-createdAt',
  tiebreak: 'j.id',
  filters: {
    // "attention" = what needs a person: failed (will retry) and dead (gave up).
    status: z
      .enum(['attention', 'queued', 'running', 'done', 'failed', 'dead', 'all'])
      .default('attention'),
    kind: z
      .string()
      .regex(/^[a-z][a-z0-9_.]{1,60}$/)
      .optional(),
  },
};

/** The Background Tasks page: failed and dead jobs, with a retry button. */
@Injectable()
export class JobsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(a: Actor, p: ListParams<{ status: string; kind?: string }>) {
    return this.tenant(a, async (tx) => {
      const where = [sql`true`];
      const s = p.filters.status;
      if (s === 'attention') where.push(sql`j.status in ('failed', 'dead')`);
      else if (s !== 'all') where.push(sql`j.status = ${s}`);
      if (p.filters.kind) where.push(sql`j.kind = ${p.filters.kind}`);
      if (p.q)
        where.push(
          sql`(j.kind ilike ${containsPattern(p.q)} or j.last_error ilike ${containsPattern(p.q)})`,
        );
      const cond = sql.join(where, sql` and `);
      const total = Number(
        (await tx.execute<{ n: string }>(sql`select count(*) as n from jobs j where ${cond}`))
          .rows[0]?.n ?? 0,
      );
      const rows = await tx.execute<{
        id: string;
        kind: string;
        status: string;
        attempts: number;
        max_attempts: number;
        run_at: Date | string;
        last_error: string | null;
        created_at: Date | string;
        finished_at: Date | string | null;
        campus: string | null;
      }>(sql`
        select j.id, j.kind, j.status, j.attempts, j.max_attempts, j.run_at, j.last_error, j.created_at, j.finished_at, c.name as campus
        from jobs j left join campuses c on c.id = j.campus_id and c.institution_id = j.institution_id
        where ${cond} order by ${orderBy(p, JOB_LIST)} ${limitOffset(p)}`);
      const counts = (
        await tx.execute<{ status: string; n: string }>(
          sql`select status, count(*) as n from jobs group by status`,
        )
      ).rows;
      return {
        ...envelope(
          rows.rows.map((r) => ({
            id: r.id,
            kind: r.kind,
            title: jobHandler(r.kind)?.options.title ?? r.kind,
            status: r.status,
            attempts: r.attempts,
            maxAttempts: r.max_attempts,
            runAt: iso(r.run_at),
            lastError: r.last_error,
            createdAt: iso(r.created_at),
            finishedAt: isoOrNull(r.finished_at),
            campus: r.campus,
          })),
          total,
          p,
        ),
        counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
      };
    });
  }

  /**
   * Puts a failed or dead task back in the queue with a fresh set of attempts. Audited.
   * Jobs enqueued at organization level (no campus) can only be updated from an all-campuses
   * context, so this runs as one and limits itself to the caller's own campus plus organization-level jobs.
   */
  retry(a: Actor, id: string) {
    const org = { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES };
    const campusId = 'campusId' in a.campus ? a.campus.campusId : null;
    return this.db.withTenant(org, async (tx) => {
      const r = await tx.execute<{ kind: string }>(sql`
        update jobs set status = 'queued', run_at = now(), attempts = 0, locked_until = null, finished_at = null
        where id = ${id} and status in ('failed', 'dead')
          and (${campusId}::uuid is null or campus_id is null or campus_id = ${campusId}::uuid)
        returning kind`);
      const row = r.rows[0];
      if (!row) {
        const exists = await tx.execute(
          sql`select 1 from jobs where id = ${id} and (${campusId}::uuid is null or campus_id is null or campus_id = ${campusId}::uuid)`,
        );
        throw new AppError(exists.rows.length ? 'JOB_NOT_RETRYABLE' : 'RESOURCE_NOT_FOUND');
      }
      await this.audit(tx, a, 'job.retried', 'job', id, { kind: row.kind });
      return { id, status: 'queued' as const };
    });
  }
}

/** Runs due jobs inside the API process when JOBS_WORKER=on (development; production uses the worker service). */
@Injectable()
export class JobsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private readonly runner: JobRunner;

  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.runner = new JobRunner(db);
  }

  onApplicationBootstrap() {
    if (this.env.JOBS_WORKER === 'on')
      this.timer = setInterval(() => {
        if (this.busy) return;
        this.busy = true;
        void this.runner
          .tick()
          .catch(() => undefined)
          .finally(() => {
            this.busy = false;
          });
      }, 10_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
