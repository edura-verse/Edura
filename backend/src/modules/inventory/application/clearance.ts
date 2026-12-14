import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';

/**
 * os-s8: the exit-clearance check for assets (Stage 3 owns the registry). The two types below are a
 * LOCAL COPY of hr/public.ts's `ClearanceProvider` / `ClearanceResult` (signature fixed at its
 * HR-SCHEMA-STABLE marker b3d5895); at the restack they become `import type ... from '../../hr/public.js'`
 * and register.ts calls `registerClearanceProvider(unreturnedAssetsProvider)`.
 */
export interface ClearanceResult {
  ok: boolean;
  detail: string;
}
export interface ClearanceProvider {
  key: string;
  label: string;
  check(tx: Tx, staffUserId: string): Promise<ClearanceResult>;
}

/** Assets a staff member still holds (a disposed asset is never "held"). */
export const unreturnedAssetsProvider: ClearanceProvider = {
  key: 'assets',
  label: 'Assets returned',
  async check(tx, staffUserId) {
    const rows = (
      await tx.execute<{ tag: string; item: string }>(sql`
        select a.tag_no as tag, i.name as item from assets a join inventory_items i on i.id = a.item_id
        where a.assignee_kind = 'staff' and a.assignee_id = ${staffUserId} and a.status <> 'disposed'
        order by a.tag_no`)
    ).rows;
    if (!rows.length) return { ok: true, detail: 'No assets held' };
    const shown = rows
      .slice(0, 5)
      .map((r) => `${r.item} (${r.tag})`)
      .join(', ');
    const more = rows.length > 5 ? ` and ${rows.length - 5} more` : '';
    return {
      ok: false,
      detail: `${rows.length} asset${rows.length === 1 ? ' is' : 's are'} not returned: ${shown}${more}`,
    };
  },
};
