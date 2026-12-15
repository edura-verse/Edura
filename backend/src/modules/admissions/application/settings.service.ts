import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { STAGE_KINDS, type StageKind } from '../infrastructure/schema.js';
import { ensureDesk, liveStages } from './desk.js';

export interface DeskSettings {
  decisionApproval: boolean;
  publicFormEnabled: boolean;
  sources: string[];
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'stage';

/** Admission Settings: the stages, the source list, decision approval and the public form switch. */
@Injectable()
export class AdmissionSettingsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  get(a: Actor) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      const [s] = (
        await tx.execute<{
          decision_approval: boolean;
          public_form_enabled: boolean;
          sources: string[];
        }>(sql`select decision_approval, public_form_enabled, sources from admission_settings`)
      ).rows;
      const counts = new Map(
        (
          await tx.execute<{ stage_id: string; n: number }>(
            sql`select stage_id, count(*)::int as n from enquiries where merged_into is null group by stage_id`,
          )
        ).rows.map((r) => [r.stage_id, r.n]),
      );
      const stages = (await liveStages(tx)).map((x) => ({
        ...x,
        enquiries: counts.get(x.id) ?? 0,
      }));
      return {
        decisionApproval: Boolean(s?.decision_approval),
        publicFormEnabled: Boolean(s?.public_form_enabled),
        sources: s?.sources ?? [],
        stages,
      };
    });
  }

  update(a: Actor, patch: Partial<DeskSettings>) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      if (patch.decisionApproval !== undefined)
        await tx.execute(
          sql`update admission_settings set decision_approval = ${patch.decisionApproval}, updated_at = now()`,
        );
      if (patch.publicFormEnabled !== undefined)
        await tx.execute(
          sql`update admission_settings set public_form_enabled = ${patch.publicFormEnabled}, updated_at = now()`,
        );
      if (patch.sources !== undefined) {
        const list = [...new Set(patch.sources.map((x) => x.trim()).filter(Boolean))];
        if (!list.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'sources', message: 'keep at least one source' },
          ]);
        await tx.execute(
          sql`update admission_settings set sources = ARRAY[${sql.join(
            list.map((x) => sql`${x}`),
            sql`, `,
          )}]::text[], updated_at = now()`,
        );
      }
      await this.audit(
        tx,
        a,
        'admissions.settings_changed',
        'admission_settings',
        a.institutionId,
        {
          ...patch,
        },
      );
    });
  }

  createStage(a: Actor, input: { name: string; kind: StageKind }) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      if (!STAGE_KINDS.includes(input.kind)) throw new AppError('VALIDATION_FAILED');
      const base = slug(input.name);
      const taken = new Set(
        (await tx.execute<{ key: string }>(sql`select key from admission_stages`)).rows.map(
          (r) => r.key,
        ),
      );
      let key = base;
      for (let i = 2; taken.has(key); i++) key = `${base}_${i}`;
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into admission_stages (institution_id, key, name, position, kind)
          values (${a.institutionId}, ${key}, ${input.name}, coalesce((select max(position) from admission_stages), 0) + 1, ${input.kind})
          returning id`)
      ).rows;
      await this.audit(tx, a, 'admissions.stage_created', 'admission_stage', r?.id, {
        name: input.name,
        kind: input.kind,
      });
      return { id: r?.id as string };
    });
  }

  renameStage(a: Actor, id: string, name: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`update admission_stages set name = ${name} where id = ${id} and archived_at is null`,
      );
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'admissions.stage_renamed', 'admission_stage', id, { name });
    });
  }

  /** `ids` must be exactly the live stages; their order becomes the board order. */
  reorder(a: Actor, ids: string[]) {
    return this.tenant(a, async (tx) => {
      const live = (await liveStages(tx)).map((s) => s.id);
      if (
        ids.length !== live.length ||
        new Set(ids).size !== ids.length ||
        !ids.every((i) => live.includes(i))
      )
        throw new AppError('VALIDATION_FAILED', [
          { path: 'ids', message: 'list every stage exactly once' },
        ]);
      for (const [i, id] of ids.entries())
        await tx.execute(sql`update admission_stages set position = ${i + 1} where id = ${id}`);
      await this.audit(tx, a, 'admissions.stages_reordered', 'admission_stage', undefined, { ids });
    });
  }

  /** A stage with enquiries in it, or the last one of its kind, stays: archive after moving them. */
  archiveStage(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const stages = await liveStages(tx);
      const s = stages.find((x) => x.id === id);
      if (!s) throw new AppError('RESOURCE_NOT_FOUND');
      if (stages.filter((x) => x.kind === s.kind).length < 2)
        throw new AppError('ADMISSIONS_STAGE_IN_USE');
      const [n] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from enquiries where stage_id = ${id}`,
        )
      ).rows;
      if (n?.n) throw new AppError('ADMISSIONS_STAGE_IN_USE');
      await tx.execute(sql`update admission_stages set archived_at = now() where id = ${id}`);
      await this.audit(tx, a, 'admissions.stage_archived', 'admission_stage', id, { name: s.name });
    });
  }
}
