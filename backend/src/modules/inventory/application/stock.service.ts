import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { cancelOpenRequest } from './approvals.js';
import { countStock, issueStock, transferStock } from './stock-ops.js';
import { requestWriteOff, type WriteOffRequest } from './write-offs.js';

/** Counted stock: where it is, how it moved, and the day-to-day writes (issue, transfer, count, write-off request). */
@Injectable()
export class StockService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  levels(
    a: Actor,
    f: {
      q?: string;
      locationId?: string;
      itemId?: string;
      low?: boolean;
      limit: number;
      offset: number;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const base = sql`from stock_levels s join inventory_items i on i.id = s.item_id
        join stock_locations l on l.id = s.location_id
        left join lateral (select round(sum(m.qty_delta::bigint * m.unit_cost_minor)::numeric / nullif(sum(m.qty_delta), 0))::int as avg
          from stock_movements m where m.item_id = s.item_id and m.kind = 'receipt') c on true
        where (s.qty <> 0 or ${f.locationId ? sql`true` : sql`false`})
        ${f.q ? sql`and (i.name ilike ${`%${f.q}%`} or i.sku ilike ${`%${f.q}%`})` : sql``}
        ${f.locationId ? sql`and s.location_id = ${f.locationId}` : sql``}
        ${f.itemId ? sql`and s.item_id = ${f.itemId}` : sql``}
        ${f.low ? sql`and i.reorder_level > 0 and s.qty <= i.reorder_level` : sql``}`;
      const [t] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n ${base}`)).rows;
      const rows = (
        await tx.execute<{
          item_id: string;
          item: string;
          sku: string | null;
          unit: string;
          reorder: number;
          location_id: string;
          location: string;
          qty: number;
          avg: number | null;
          unit_cost: number;
        }>(sql`select s.item_id, i.name as item, i.sku, i.unit, i.reorder_level as reorder, s.location_id,
            l.name as location, s.qty, c.avg, i.unit_cost_minor as unit_cost
          ${base} order by lower(i.name), l.name limit ${f.limit} offset ${f.offset}`)
      ).rows;
      return {
        total: t?.n ?? 0,
        rows: rows.map((r) => {
          const cost = r.avg ?? r.unit_cost;
          return {
            itemId: r.item_id,
            item: r.item,
            sku: r.sku,
            unit: r.unit,
            reorderLevel: r.reorder,
            locationId: r.location_id,
            location: r.location,
            qty: r.qty,
            unitCostMinor: cost,
            valueMinor: r.qty * cost,
            low: r.reorder > 0 && r.qty <= r.reorder,
          };
        }),
      };
    });
  }

  movements(
    a: Actor,
    f: {
      itemId?: string;
      locationId?: string;
      kind?: string;
      from?: string;
      to?: string;
      limit: number;
      offset: number;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const where = sql`where true ${f.itemId ? sql`and m.item_id = ${f.itemId}` : sql``}
        ${f.locationId ? sql`and m.location_id = ${f.locationId}` : sql``}
        ${f.kind ? sql`and m.kind = ${f.kind}` : sql``}
        ${f.from ? sql`and m.created_at >= ${f.from}::date` : sql``}
        ${f.to ? sql`and m.created_at < (${f.to}::date + 1)` : sql``}`;
      const [t] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from stock_movements m ${where}`,
        )
      ).rows;
      const rows = (
        await tx.execute<{
          id: string;
          kind: string;
          item: string;
          item_id: string;
          location: string;
          qty: number;
          cost: number;
          note: string | null;
          by: string;
          at: string;
        }>(sql`select m.id, m.kind, i.name as item, m.item_id, l.name as location, m.qty_delta as qty,
            m.unit_cost_minor as cost, m.note, u.display_name as by, m.created_at::text as at
          from stock_movements m join inventory_items i on i.id = m.item_id
          join stock_locations l on l.id = m.location_id join users u on u.id = m.created_by
          ${where} order by m.created_at desc, m.id desc limit ${f.limit} offset ${f.offset}`)
      ).rows;
      return {
        total: t?.n ?? 0,
        rows: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          item: r.item,
          itemId: r.item_id,
          location: r.location,
          qtyDelta: r.qty,
          unitCostMinor: r.cost,
          note: r.note,
          by: r.by,
          at: r.at,
        })),
      };
    });
  }

  issue(
    a: Actor,
    p: { itemId: string; locationId: string; qty: number; note?: string; idempotencyKey?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await issueStock(tx, a, p);
      if (!r.replayed)
        await this.audit(tx, a, 'inventory.issued', 'inventory_item', p.itemId, {
          qty: p.qty,
          locationId: p.locationId,
          ...(p.note ? { note: p.note } : {}),
        });
      return r;
    });
  }

  transfer(
    a: Actor,
    p: {
      itemId: string;
      fromLocationId: string;
      toLocationId: string;
      qty: number;
      note?: string;
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await transferStock(tx, a, p);
      if (!r.replayed)
        await this.audit(tx, a, 'inventory.transferred', 'inventory_item', p.itemId, {
          qty: p.qty,
          from: p.fromLocationId,
          to: p.toLocationId,
        });
      return r;
    });
  }

  count(
    a: Actor,
    p: {
      locationId: string;
      lines: { itemId: string; countedQty: number }[];
      note?: string;
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const changes = await countStock(tx, a, p);
      await this.audit(tx, a, 'inventory.counted', 'stock_location', p.locationId, {
        lines: p.lines.length,
        adjusted: changes.filter((c) => c.delta !== 0).length,
      });
      return { changes };
    });
  }

  // ── write-offs (stock and assets) ───────────────────────────────────────────
  requestWriteOff(a: Actor, p: WriteOffRequest) {
    return this.tenant(a, (tx) => requestWriteOff(tx, a, p));
  }

  writeOffs(a: Actor, f: { status?: string; limit: number; offset: number }) {
    return this.tenant(a, async (tx) => {
      const where = sql`where true ${f.status ? sql`and w.status = ${f.status}` : sql``}`;
      const [t] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from stock_write_offs w ${where}`,
        )
      ).rows;
      const rows = (
        await tx.execute<{
          id: string;
          target_kind: string;
          status: string;
          reason: string;
          qty: number | null;
          item: string | null;
          location: string | null;
          asset_id: string | null;
          tag: string | null;
          by: string;
          at: string;
        }>(sql`select w.id, w.target_kind, w.status, w.reason, w.qty, i.name as item, l.name as location,
            w.asset_id, a.tag_no as tag, u.display_name as by, w.created_at::text as at
          from stock_write_offs w join users u on u.id = w.requested_by
          left join inventory_items i on i.id = w.item_id left join stock_locations l on l.id = w.location_id
          left join assets a on a.id = w.asset_id
          ${where} order by w.created_at desc limit ${f.limit} offset ${f.offset}`)
      ).rows;
      return {
        total: t?.n ?? 0,
        rows: rows.map((r) => ({
          id: r.id,
          targetKind: r.target_kind,
          status: r.status,
          reason: r.reason,
          qty: r.qty,
          item: r.item,
          location: r.location,
          assetId: r.asset_id,
          tagNo: r.tag,
          requestedBy: r.by,
          createdAt: r.at,
        })),
      };
    });
  }

  /** The person who asked withdraws a write-off that is still waiting. */
  cancelWriteOff(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [w] = (
        await tx.execute<{ by: string }>(
          sql`select requested_by as by from stock_write_offs where id = ${id}`,
        )
      ).rows;
      if (!w || w.by !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
      // The kind's onCancelled marks the write-off cancelled in this same transaction.
      await cancelOpenRequest(tx, { ...a, permissions: new Set<string>() }, 'stock_write_off', id);
    });
  }
}
