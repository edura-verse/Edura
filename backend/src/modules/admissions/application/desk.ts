import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { DEFAULT_STAGES } from '../domain/rules.js';
import type { StageKind } from '../infrastructure/schema.js';

export type Stage = {
  id: string;
  key: string;
  name: string;
  position: number;
  kind: StageKind;
};

/**
 * First use of the admission desk: the settings row and the default stages. Safe to race: both
 * inserts do nothing when the row is already there, so two first requests end up with one set.
 */
export async function ensureDesk(tx: Tx, institutionId: string): Promise<void> {
  await tx.execute(sql`
    insert into admission_settings (institution_id) values (${institutionId})
    on conflict (institution_id) do nothing`);
  const [n] = (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from admission_stages`)
  ).rows;
  if (n?.n) return;
  for (const [i, s] of DEFAULT_STAGES.entries())
    await tx.execute(sql`
      insert into admission_stages (institution_id, key, name, position, kind)
      values (${institutionId}, ${s.key}, ${s.name}, ${i + 1}, ${s.kind})
      on conflict (institution_id, key) do nothing`);
}

/** Live stages in board order. */
export async function liveStages(tx: Tx): Promise<Stage[]> {
  const r = await tx.execute<Stage>(sql`
    select id, key, name, position, kind from admission_stages
    where archived_at is null order by position, name`);
  return r.rows;
}

/** The stage new enquiries land in, or where a decision / enrolment moves them: first live stage of that kind. */
export async function firstOfKind(tx: Tx, kind: StageKind): Promise<Stage> {
  const s = (await liveStages(tx)).find((x) => x.kind === kind);
  if (!s) throw new AppError('ADMISSIONS_STAGE_IN_USE');
  return s;
}
