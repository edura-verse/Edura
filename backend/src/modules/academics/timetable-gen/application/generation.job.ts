import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../../platform/audit/audit.js';
import type { Actor } from '../../../../platform/authz/actor.js';
import type { Tx } from '../../../../platform/db/db.js';
import { AppError } from '../../../../platform/errors/app-error.js';
import type { JobContext } from '../../../../platform/jobs/registry.js';
import { solveAsync } from '../domain/solver.js';
import type { GenResult } from '../domain/types.js';
import { humanize, loadGenInput } from './gen-input.js';

// Plain functions only (no Nest): the worker process loads this file without the API's module graph.

const ENTRY_CHUNK = 200;

/** Writes a solver result into a draft version, replacing whatever lessons it held. */
export async function storeResult(
  tx: Tx,
  a: Actor,
  v: { id: string; campusId: string },
  res: GenResult,
  names: Map<string, string>,
) {
  await tx.execute(sql`delete from timetable_version_entries where version_id = ${v.id}`);
  for (let i = 0; i < res.placed.length; i += ENTRY_CHUNK) {
    const chunk = res.placed.slice(i, i + ENTRY_CHUNK);
    const values = chunk.map(
      (l) =>
        sql`(${a.institutionId}, ${v.campusId}, ${v.id}, ${l.classId}, ${l.day}, ${l.periodId}, ${l.subjectId}, ${l.teacherId}, ${l.roomId}, ${l.fixed})`,
    );
    await tx.execute(
      sql`insert into timetable_version_entries
            (institution_id, campus_id, version_id, class_id, day, period_id, subject_id, teacher_user_id, room_id, fixed)
          values ${sql.join(values, sql`, `)}`,
    );
  }
  const issues = res.issues.map((i) => ({ ...i, message: humanize(i.message, names) }));
  const unplaced = res.unplaced.map((u) => ({ ...u, reason: humanize(u.reason, names) }));
  await tx.execute(sql`
    update timetable_versions set generation_status = 'done', progress = 100, stage = 'Done', error = null,
      outcome = ${res.status}, quality = ${res.score.quality}, breakdown = ${JSON.stringify({ penalty: res.score.penalty, ...res.score.breakdown })}::jsonb,
      issues = ${JSON.stringify(issues)}::jsonb, unplaced = ${JSON.stringify(unplaced)}::jsonb,
      stats = ${JSON.stringify(res.stats)}::jsonb
    where id = ${v.id}`);
}

export const GENERATE_JOB = 'timetable_generate';
export interface GenerateJobPayload {
  versionId: string;
}

/**
 * The job body (`timetable_generate`, registered in modules/academics/register.ts): runs in the
 * worker, keeps the version row's progress up to date and stores the result. A failure is stored on
 * the version where the page shows it; the job itself then still counts as done.
 */
export async function runTimetableGeneration(ctx: JobContext<GenerateJobPayload>): Promise<void> {
  const { versionId } = ctx.job.payload;
  const institutionId = ctx.job.institutionId;
  const run = ctx.run;
  let who: { campusId: string; userId: string } | null = null;
  try {
    const claimed = await run(async (tx) => {
      const v = (
        await tx.execute<{ campus_id: string; created_by: string }>(
          sql`select campus_id, created_by from timetable_versions where id = ${versionId}`,
        )
      ).rows[0];
      if (!v) return null; // the version is gone
      who = { campusId: v.campus_id, userId: v.created_by };
      // A retry after a crash finds it 'running': start again. 'done' and 'failed' are left alone.
      const r = await tx.execute<{
        params: { classIds: string[]; timeBudgetSec: number; seed: number };
      }>(
        sql`update timetable_versions set generation_status = 'running', progress = 1, stage = 'Checking the inputs'
            where id = ${versionId} and generation_status in ('queued', 'running') returning params`,
      );
      const row = r.rows[0];
      if (!row) return null;
      return {
        params: row.params,
        loaded: await loadGenInput(tx, { campusId: v.campus_id, classIds: row.params.classIds }),
      };
    });
    if (!claimed || !who) return;
    const me: { campusId: string; userId: string } = who;
    const { params, loaded } = claimed;

    // Progress goes to the database at most every ~700 ms, one write at a time.
    let last = 0;
    let writing: Promise<unknown> = Promise.resolve();
    const onProgress = (pct: number, stage: string) => {
      const now = Date.now();
      if (pct < 100 && now - last < 700) return;
      last = now;
      writing = writing
        .then(() =>
          run((tx) =>
            tx.execute(
              sql`update timetable_versions set progress = ${Math.min(99, pct)}, stage = ${stage} where id = ${versionId} and generation_status = 'running'`,
            ),
          ),
        )
        .then(() => ctx.heartbeat())
        .catch(() => {});
    };
    const res = await solveAsync(loaded.input, {
      timeBudgetMs: params.timeBudgetSec * 1000,
      seed: params.seed,
      onProgress,
    });
    await writing;
    const actor: Actor = { institutionId, userId: me.userId, campus: { campusId: me.campusId } };
    await run(async (tx) => {
      await storeResult(tx, actor, { id: versionId, campusId: me.campusId }, res, loaded.names);
      await recordAudit(tx, {
        institutionId,
        actorUserId: me.userId,
        action: 'timetable.generation_finished',
        entityType: 'timetable_version',
        entityId: versionId,
        meta: {
          outcome: res.status,
          quality: res.score.quality,
          placed: res.placed.length,
          unplaced: res.unplaced.reduce((n, u) => n + u.count, 0),
        },
      });
    });
  } catch (e) {
    const message =
      e instanceof AppError ? e.code : 'The generator stopped unexpectedly. Try again.';
    const userId = (who as { userId: string } | null)?.userId;
    await run(async (tx) => {
      await tx.execute(
        sql`update timetable_versions set generation_status = 'failed', stage = 'Failed', error = ${message}
            where id = ${versionId} and generation_status in ('queued', 'running')`,
      );
      if (userId)
        await recordAudit(tx, {
          institutionId,
          actorUserId: userId,
          action: 'timetable.generation_failed',
          entityType: 'timetable_version',
          entityId: versionId,
        });
    }).catch(() => {});
  }
}
