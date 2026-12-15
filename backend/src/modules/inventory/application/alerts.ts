import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { getSettings } from './shared.js';

/**
 * The daily low-stock notice. Run it inside an organization-level tenant transaction for the
 * institute (the job queue's context). For each campus it lists the items whose stock THERE is at
 * or below the reorder level and tells that campus's `inventory:manage` holders. It sends at most
 * once a day per institute, so a re-run (a retried job) sends nothing more.
 */
export async function runLowStockAlert(
  tx: Tx,
  institutionId: string,
): Promise<{ notified: number }> {
  const settings = await getSettings(tx, institutionId);
  if (!settings.lowStockAlerts) return { notified: 0 };
  const today = await todayFor(tx);
  const claimed = await tx.execute(sql`update inventory_settings set last_alert_on = ${today}::date
    where institution_id = ${institutionId} and (last_alert_on is null or last_alert_on < ${today}::date)`);
  if (!claimed.rowCount) return { notified: 0 };
  const lows = (
    await tx.execute<{
      campus: string;
      name: string;
      unit: string;
      qty: number;
      reorder: number;
    }>(sql`
      select s.campus_id as campus, i.name, i.unit, sum(s.qty)::int as qty, i.reorder_level as reorder
      from stock_levels s join inventory_items i on i.id = s.item_id
      where i.archived_at is null and i.reorder_level > 0
      group by s.campus_id, i.id, i.name, i.unit, i.reorder_level
      having sum(s.qty) <= i.reorder_level order by s.campus_id, lower(i.name)`)
  ).rows;
  let notified = 0;
  const byCampus = new Map<string, typeof lows>();
  for (const l of lows) byCampus.set(l.campus, [...(byCampus.get(l.campus) ?? []), l]);
  for (const [campus, items] of byCampus) {
    const people = (
      await tx.execute<{ u: string }>(sql`
        select distinct m.user_id as u from memberships m
        join membership_roles mr on mr.membership_id = m.id
        join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
        where m.institution_id = ${institutionId} and m.status = 'active'
          and rp.permission_key = 'inventory:manage' and (mr.campus_id is null or mr.campus_id = ${campus})`)
    ).rows.map((r) => r.u);
    const shown = items.slice(0, 5).map((i) => `${i.name} (${i.qty} ${i.unit})`);
    const more = items.length > 5 ? ` and ${items.length - 5} more` : '';
    notified += await notifyUsers(tx, institutionId, people, {
      kind: 'announcement',
      title: `Low stock: ${items.length} item${items.length === 1 ? '' : 's'} at or below the reorder level`,
      body: `${shown.join(', ')}${more}`,
      link: '/inventory/stock?low=1',
      campusId: campus,
    });
  }
  return { notified };
}
