import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { invalid } from '../../../platform/errors/app-error.js';
import { inInstitute, orgRun } from './org-run.js';

/** What the head office may set as an institute default. Each maps to one institution_settings column. */
export const DEFAULT_KEYS = [
  'passingPercent',
  'libraryFinePerDayMinor',
  'workingDays',
  'brandColor',
] as const;
export type DefaultKey = (typeof DEFAULT_KEYS)[number];
export type Defaults = Partial<{
  passingPercent: number;
  libraryFinePerDayMinor: number;
  workingDays: number[];
  brandColor: string;
}>;

@Injectable()
export class OrgSettingsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  get(a: Actor) {
    return orgRun(this.db, a, async (tx) => {
      const d =
        (await tx.execute<{ defaults: Defaults }>(sql`select defaults from org_settings`)).rows[0]
          ?.defaults ?? {};
      const institutes = (
        await tx.execute<Record<string, unknown>>(
          sql`select id, legal_name as name from institutions where organization_id = current_org_id() order by created_at`,
        )
      ).rows;
      return { defaults: d, institutes };
    });
  }

  save(a: Actor, defaults: Defaults) {
    return orgRun(this.db, a, async (tx) => {
      await tx.execute(sql`
        insert into org_settings (defaults, updated_by) values (${JSON.stringify(defaults)}::jsonb, ${a.userId})
        on conflict (organization_id) do update set defaults = excluded.defaults, updated_by = excluded.updated_by, updated_at = now()`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'org.defaults_saved',
        entityType: 'organization',
        meta: { keys: Object.keys(defaults) },
      });
    });
  }

  /** Applies the saved defaults for `keys` to the chosen institutes (a copy: each institute may change it later). */
  push(a: Actor, input: { institutionIds: string[]; keys: DefaultKey[] }) {
    return orgRun(this.db, a, async (tx) => {
      const d =
        (await tx.execute<{ defaults: Defaults }>(sql`select defaults from org_settings`)).rows[0]
          ?.defaults ?? {};
      for (const k of input.keys)
        if (d[k] === undefined) throw invalid('keys', `no default set for ${k}`);
      for (const inst of new Set(input.institutionIds)) {
        await inInstitute(tx, a.institutionId, inst, async () => {
          const col = {
            passingPercent: d.passingPercent ?? null,
            libraryFinePerDayMinor: d.libraryFinePerDayMinor ?? null,
            workingDays: d.workingDays ?? null,
            brandColor: d.brandColor ?? null,
          };
          const set = (k: DefaultKey) => input.keys.includes(k);
          // Only the chosen columns change; the others keep what the institute has.
          await tx.execute(
            sql`insert into institution_settings (institution_id) values (${inst}) on conflict (institution_id) do nothing`,
          );
          if (set('passingPercent'))
            await tx.execute(
              sql`update institution_settings set passing_percent = ${col.passingPercent}, updated_at = now() where institution_id = ${inst}`,
            );
          if (set('libraryFinePerDayMinor'))
            await tx.execute(
              sql`update institution_settings set library_fine_per_day_minor = ${col.libraryFinePerDayMinor}, updated_at = now() where institution_id = ${inst}`,
            );
          if (set('workingDays'))
            await tx.execute(
              sql`update institution_settings set working_days = array[${sql.join(
                (col.workingDays ?? []).map((x) => sql`${x}::smallint`),
                sql`, `,
              )}]::smallint[], updated_at = now() where institution_id = ${inst}`,
            );
          if (set('brandColor'))
            await tx.execute(
              sql`update institution_settings set brand_color = ${col.brandColor}, updated_at = now() where institution_id = ${inst}`,
            );
          await recordAudit(tx, {
            institutionId: inst,
            actorUserId: a.userId,
            action: 'org.defaults_pushed',
            entityType: 'institution_settings',
            meta: { keys: input.keys },
          });
        });
      }
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'org.defaults_push',
        entityType: 'organization',
        meta: { keys: input.keys, institutes: new Set(input.institutionIds).size },
      });
      return { pushed: new Set(input.institutionIds).size };
    });
  }
}
