import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { depreciation } from '../domain/depreciation.js';

/** The numbers: dashboard, stock valuation, low stock and asset depreciation. Always computed now, never stored. */
@Injectable()
export class InventoryReportsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  dashboard(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [c] = (
        await tx.execute<{
          items: number;
          low: number;
          value: string;
          open_pos: number;
          pending_write_offs: number;
        }>(sql`select
            (select count(*)::int from inventory_items where archived_at is null) as items,
            (select count(*)::int from (select i.id from inventory_items i
               left join stock_levels s on s.item_id = i.id
               where i.archived_at is null and i.kind = 'consumable' and i.reorder_level > 0
               group by i.id, i.reorder_level having coalesce(sum(s.qty), 0) <= i.reorder_level) x) as low,
            (select coalesce(sum(s.qty::bigint * coalesce(c.avg, i.unit_cost_minor)), 0)::text
               from stock_levels s join inventory_items i on i.id = s.item_id
               left join lateral (select round(sum(m.qty_delta::bigint * m.unit_cost_minor)::numeric / nullif(sum(m.qty_delta), 0))::int as avg
                 from stock_movements m where m.item_id = s.item_id and m.kind = 'receipt') c on true) as value,
            (select count(*)::int from purchase_orders where status in ('pending_approval', 'approved', 'ordered', 'partially_received')) as open_pos,
            (select count(*)::int from stock_write_offs where status = 'pending') as pending_write_offs`)
      ).rows;
      const assets = (
        await tx.execute<{ status: string; n: number }>(
          sql`select status, count(*)::int as n from assets group by status`,
        )
      ).rows;
      const byStatus = { in_store: 0, assigned: 0, under_maintenance: 0, disposed: 0 } as Record<
        string,
        number
      >;
      for (const r of assets) byStatus[r.status] = r.n;
      const lowItems = await this.lowStockRows(tx);
      const recent = (
        await tx.execute<{
          id: string;
          kind: string;
          item: string;
          location: string;
          qty: number;
          at: string;
        }>(sql`
          select m.id, m.kind, i.name as item, l.name as location, m.qty_delta as qty, m.created_at::text as at
          from stock_movements m join inventory_items i on i.id = m.item_id
          join stock_locations l on l.id = m.location_id order by m.created_at desc, m.id desc limit 8`)
      ).rows;
      return {
        items: c?.items ?? 0,
        lowStockCount: c?.low ?? 0,
        stockValueMinor: Number(c?.value ?? 0),
        openPurchaseOrders: c?.open_pos ?? 0,
        pendingWriteOffs: c?.pending_write_offs ?? 0,
        assets: byStatus,
        lowStock: lowItems.slice(0, 8),
        recentMovements: recent.map((r) => ({
          id: r.id,
          kind: r.kind,
          item: r.item,
          location: r.location,
          qtyDelta: r.qty,
          at: r.at,
        })),
      };
    });
  }

  private async lowStockRows(tx: Tx) {
    return (
      await tx.execute<{
        id: string;
        name: string;
        unit: string;
        on_hand: number;
        reorder: number;
      }>(sql`
        select i.id, i.name, i.unit, coalesce(sum(s.qty), 0)::int as on_hand, i.reorder_level as reorder
        from inventory_items i left join stock_levels s on s.item_id = i.id
        where i.archived_at is null and i.kind = 'consumable' and i.reorder_level > 0
        group by i.id, i.name, i.unit, i.reorder_level
        having coalesce(sum(s.qty), 0) <= i.reorder_level
        order by (coalesce(sum(s.qty), 0) - i.reorder_level), lower(i.name)`)
    ).rows.map((r) => ({
      itemId: r.id,
      item: r.name,
      unit: r.unit,
      onHand: r.on_hand,
      reorderLevel: r.reorder,
      shortfall: Math.max(0, r.reorder - r.on_hand),
    }));
  }

  lowStock(a: Actor) {
    return this.tenant(a, (tx) => this.lowStockRows(tx));
  }

  /** Counted stock at average receipt cost, plus the register's cost and book value, as of today. */
  valuation(a: Actor, f: { locationId?: string; categoryId?: string }) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          id: string;
          name: string;
          category: string | null;
          unit: string;
          qty: number;
          cost: number;
        }>(sql`select i.id, i.name, c.name as category, i.unit, sum(s.qty)::int as qty,
            coalesce(av.avg, i.unit_cost_minor) as cost
          from stock_levels s join inventory_items i on i.id = s.item_id
          left join inventory_categories c on c.id = i.category_id
          left join lateral (select round(sum(m.qty_delta::bigint * m.unit_cost_minor)::numeric / nullif(sum(m.qty_delta), 0))::int as avg
            from stock_movements m where m.item_id = s.item_id and m.kind = 'receipt') av on true
          where s.qty <> 0 ${f.locationId ? sql`and s.location_id = ${f.locationId}` : sql``}
            ${f.categoryId ? sql`and i.category_id = ${f.categoryId}` : sql``}
          group by i.id, i.name, c.name, i.unit, av.avg, i.unit_cost_minor order by lower(i.name)`)
      ).rows.map((r) => ({
        itemId: r.id,
        item: r.name,
        category: r.category,
        unit: r.unit,
        qty: r.qty,
        unitCostMinor: r.cost,
        valueMinor: r.qty * r.cost,
      }));
      return { rows, totalMinor: rows.reduce((s, r) => s + r.valueMinor, 0) };
    });
  }

  /** Straight-line depreciation of the register as of a date (default today). */
  depreciation(a: Actor, f: { asOf?: string; includeDisposed?: boolean }) {
    return this.tenant(a, async (tx) => {
      const asOf = f.asOf ?? (await todayFor(tx));
      const assets = (
        await tx.execute<{
          id: string;
          tag: string;
          item: string;
          status: string;
          purchase_date: string;
          cost: number;
          salvage: number;
          life: number | null;
          disposed_at: string | null;
          location: string | null;
        }>(sql`select a.id, a.tag_no as tag, i.name as item, a.status, a.purchase_date::text, a.purchase_cost_minor as cost,
            a.salvage_minor as salvage, a.useful_life_months as life, a.disposed_at::text, l.name as location
          from assets a join inventory_items i on i.id = a.item_id left join stock_locations l on l.id = a.location_id
          where a.purchase_date <= ${asOf}::date ${f.includeDisposed ? sql`` : sql`and a.status <> 'disposed'`}
          order by a.tag_no`)
      ).rows;
      const rows = assets.map((r) => ({
        assetId: r.id,
        tagNo: r.tag,
        item: r.item,
        status: r.status,
        location: r.location,
        purchaseDate: r.purchase_date,
        costMinor: r.cost,
        salvageMinor: r.salvage,
        usefulLifeMonths: r.life,
        ...depreciation(
          {
            purchaseDate: r.purchase_date,
            costMinor: r.cost,
            salvageMinor: r.salvage,
            usefulLifeMonths: r.life,
            disposedOn: r.disposed_at?.slice(0, 10) ?? null,
          },
          asOf,
        ),
      }));
      const live = rows.filter((r) => r.status !== 'disposed');
      return {
        asOf,
        rows,
        totals: {
          costMinor: live.reduce((s, r) => s + r.costMinor, 0),
          accumulatedMinor: live.reduce((s, r) => s + r.accumulatedMinor, 0),
          bookValueMinor: live.reduce((s, r) => s + r.bookValueMinor, 0),
        },
      };
    });
  }
}
