import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { INPUTS, KINDS } from '../domain/kinds.js';

export const templateInput = z.object({
  kind: z.enum(KINDS),
  name: z.string().trim().min(1).max(100),
  inputs: z.record(z.string(), z.unknown()),
  shared: z.boolean().default(false),
});

/** Template Library: saved sets of curriculum inputs, private or shared with the whole institute. */
@Injectable()
export class TemplatesService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(s: Actor, kind?: string) {
    return this.tenant(s, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        kind: string;
        name: string;
        inputs: unknown;
        shared: boolean;
        owner: string;
        owner_id: string;
      }>(sql`
        select t.id, t.kind, t.name, t.inputs, t.shared, u.display_name as owner, t.owner_user_id as owner_id
        from ai_templates t join users u on u.id = t.owner_user_id
        where (t.shared or t.owner_user_id = ${s.userId}) ${kind ? sql`and t.kind = ${kind}` : sql``}
        order by t.created_at desc limit 200`);
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.name,
        inputs: r.inputs,
        shared: r.shared,
        owner: r.owner,
        mine: r.owner_id === s.userId,
      }));
    });
  }

  create(s: Actor, input: z.infer<typeof templateInput>) {
    // A preset holds curriculum inputs only; the same schema as a real run decides what is allowed.
    // A PDF's text is never part of one, and a test may be saved before it has a PDF or a request.
    const { source: _, ...given } = input.inputs;
    const parsed = INPUTS[input.kind].safeParse(
      input.kind === 'quiz' && !given.prompt ? { ...given, prompt: 'from a PDF' } : given,
    );
    if (!parsed.success)
      throw new AppError(
        'VALIDATION_FAILED',
        parsed.error.issues.map((i) => ({
          path: `inputs.${i.path.join('.')}`,
          message: i.message,
        })),
      );
    // Keep what was typed, not the stand-ins the check needed.
    const saved =
      input.kind === 'quiz'
        ? { ...parsed.data, prompt: given.prompt ?? '', topic: given.topic ?? '' }
        : parsed.data;
    return this.tenant(s, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into ai_templates (institution_id, owner_user_id, kind, name, inputs, shared)
        values (${s.institutionId}, ${s.userId}, ${input.kind}, ${input.name}, ${JSON.stringify(saved)}::jsonb, ${input.shared})
        returning id`);
      const id = rows[0]?.id as string;
      await this.audit(tx, s, 'ai.template_saved', 'ai_template', id, {
        kind: input.kind,
        shared: input.shared,
      });
      return { id };
    });
  }

  /** The owner removes their own; an administrator (settings:manage) may remove any. */
  remove(s: Actor, id: string, admin: boolean) {
    return this.tenant(s, async (tx) => {
      const { rowCount } = await tx.execute(sql`
        delete from ai_templates where id = ${id} and (owner_user_id = ${s.userId} or ${admin})`);
      if (!rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, s, 'ai.template_removed', 'ai_template', id);
    });
  }
}
