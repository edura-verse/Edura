import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../../platform/authz/actor.js';
import { Db } from '../../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../../platform/db/tenant-service.js';
import { AppError } from '../../../../platform/errors/app-error.js';
import { enqueueJob } from '../../../../platform/jobs/queue.js';
import { loadGenInput } from './gen-input.js';
import { GENERATE_JOB, type GenerateJobPayload } from './generation.job.js';

export interface GenerateInput {
  name?: string;
  classIds?: string[];
  /** Search time; the timetable found by then is kept. 5 to 120 s, default 20. */
  timeBudgetSec?: number;
  seed?: number;
}

/** Creates the draft version and queues the generation job; the page follows the version's status. */
@Injectable()
export class GenerationService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  async start(a: Actor, input: GenerateInput): Promise<{ id: string }> {
    if (!('campusId' in a.campus))
      throw new AppError('VALIDATION_FAILED', [{ path: 'campusId', message: 'choose a campus' }]);
    const campusId = a.campus.campusId;
    try {
      return await this.tenant(a, async (tx) => {
        // A run that never reported back (the worker was down for good) must not block the campus forever.
        await tx.execute(
          sql`update timetable_versions set generation_status = 'failed', stage = 'Failed',
                error = 'The generator stopped unexpectedly. Try again.'
              where campus_id = ${campusId} and generation_status in ('queued', 'running')
                and created_at < now() - interval '30 minutes'`,
        );
        const busy = await tx.execute(
          sql`select 1 from timetable_versions where campus_id = ${campusId} and generation_status in ('queued', 'running')`,
        );
        if (busy.rows.length) throw new AppError('TIMETABLE_GENERATION_BUSY');
        const loaded = await loadGenInput(tx, { campusId, classIds: input.classIds });
        if (loaded.input.requirements.length === 0)
          throw new AppError('TIMETABLE_NOTHING_TO_GENERATE');
        const params = {
          classIds: loaded.classIds,
          timeBudgetSec: Math.min(120, Math.max(5, input.timeBudgetSec ?? 20)),
          seed: input.seed ?? Math.floor(Math.random() * 1_000_000),
        };
        const name = input.name?.trim() || `Draft ${new Date().toISOString().slice(0, 10)}`;
        const row = (
          await tx.execute<{ id: string }>(
            sql`insert into timetable_versions (institution_id, campus_id, name, status, source, generation_status, progress, stage, params, created_by)
                values (${a.institutionId}, ${campusId}, ${name}, 'draft', 'generated', 'queued', 0, 'Waiting to start',
                        ${JSON.stringify(params)}::jsonb, ${a.userId}) returning id`,
          )
        ).rows[0];
        const id = row?.id as string;
        // The job exists if and only if the version does: same transaction.
        await enqueueJob(
          tx,
          { institutionId: a.institutionId, userId: a.userId, campusId },
          {
            kind: GENERATE_JOB,
            payload: { versionId: id } satisfies GenerateJobPayload,
            idempotencyKey: `${GENERATE_JOB}:${id}`,
          },
        );
        await this.audit(tx, a, 'timetable.generation_started', 'timetable_version', id, {
          name,
          classes: loaded.classIds.length,
        });
        return { id };
      });
    } catch (e) {
      if (pgConstraint(e) === 'timetable_versions_one_running')
        throw new AppError('TIMETABLE_GENERATION_BUSY');
      throw e;
    }
  }
}
