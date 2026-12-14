import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';

export interface HeadInput {
  name: string;
  kind: string;
  taxable: boolean;
}

@Injectable()
export class FeeHeadsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          kind: string;
          taxable: boolean;
          active: boolean;
          uses: number;
        }>(sql`
          select h.id, h.name, h.kind, h.taxable, h.active,
            ((select count(*) from fee_structures s where s.fee_head_id = h.id) + (select count(*) from fee_vouchers v where v.fee_head_id = h.id))::int as uses
          from fee_heads h order by h.active desc, lower(h.name)`)
      ).rows.map((h) => ({
        id: h.id,
        name: h.name,
        kind: h.kind,
        taxable: h.taxable,
        active: h.active,
        uses: h.uses,
      })),
    );
  }

  async create(a: Actor, i: HeadInput) {
    try {
      return await this.tenant(a, async (tx) => {
        const [r] = (
          await tx.execute<{ id: string }>(sql`
            insert into fee_heads (institution_id, name, kind, taxable) values (${a.institutionId}, ${i.name}, ${i.kind}, ${i.taxable})
            returning id`)
        ).rows;
        await this.audit(tx, a, 'fees.head_created', 'fee_head', r?.id, { ...i });
        return { id: r?.id as string };
      });
    } catch (e) {
      if (pgConstraint(e) === 'fee_heads_name_key') throw new AppError('FEE_HEAD_NAME_TAKEN');
      throw e;
    }
  }

  /** A head is renamed or archived, never deleted: vouchers and structures keep pointing at it. */
  async update(a: Actor, id: string, i: Partial<HeadInput> & { active?: boolean }) {
    try {
      await this.tenant(a, async (tx) => {
        const r = await tx.execute(sql`
          update fee_heads set name = coalesce(${i.name ?? null}, name), kind = coalesce(${i.kind ?? null}, kind),
            taxable = coalesce(${i.taxable ?? null}, taxable), active = coalesce(${i.active ?? null}, active)
          where id = ${id}`);
        if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
        await this.audit(tx, a, 'fees.head_updated', 'fee_head', id, { ...i });
      });
    } catch (e) {
      if (pgConstraint(e) === 'fee_heads_name_key') throw new AppError('FEE_HEAD_NAME_TAKEN');
      throw e;
    }
  }
}
