import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { depreciation } from '../domain/depreciation.js';
import { assetTagFromScan } from '../domain/tags.js';
import {
  type AssigneeKind,
  assignAsset,
  createAssets,
  finishMaintenance,
  lockAsset,
  returnAsset,
  startMaintenance,
} from './asset-ops.js';
import { campusFor, itemOf, placeOf } from './shared.js';

const SELECT = sql`select a.id, a.tag_no, a.item_id, i.name as item, i.unit, a.serial_no, a.status,
    a.purchase_date::text as purchase_date, a.purchase_cost_minor as cost, a.useful_life_months as life,
    a.salvage_minor as salvage, a.location_id, l.name as location, a.campus_id, a.assignee_kind, a.assignee_id,
    coalesce(u.display_name, r.name, c.name || ' · ' || sc.name) as assignee, a.notes,
    a.disposed_at::text as disposed_at, a.disposal_reason
  from assets a join inventory_items i on i.id = a.item_id
  left join stock_locations l on l.id = a.location_id
  left join users u on a.assignee_kind = 'staff' and u.id = a.assignee_id
  left join rooms r on a.assignee_kind = 'room' and r.id = a.assignee_id
  left join classes c on a.assignee_kind = 'class' and c.id = a.assignee_id
  left join sections sc on sc.id = c.section_id`;

type AssetDbRow = {
  id: string;
  tag_no: string;
  item_id: string;
  item: string;
  unit: string;
  serial_no: string | null;
  status: string;
  purchase_date: string;
  cost: number;
  life: number | null;
  salvage: number;
  location_id: string | null;
  location: string | null;
  campus_id: string;
  assignee_kind: AssigneeKind | null;
  assignee_id: string | null;
  assignee: string | null;
  notes: string | null;
  disposed_at: string | null;
  disposal_reason: string | null;
};

const shape = (r: AssetDbRow, today: string) => ({
  id: r.id,
  tagNo: r.tag_no,
  itemId: r.item_id,
  item: r.item,
  serialNo: r.serial_no,
  status: r.status,
  purchaseDate: r.purchase_date,
  purchaseCostMinor: r.cost,
  usefulLifeMonths: r.life,
  salvageMinor: r.salvage,
  locationId: r.location_id,
  location: r.location,
  campusId: r.campus_id,
  assigneeKind: r.assignee_kind,
  assigneeId: r.assignee_id,
  assignee: r.assignee,
  notes: r.notes,
  disposedAt: r.disposed_at,
  disposalReason: r.disposal_reason,
  depreciation: depreciation(
    {
      purchaseDate: r.purchase_date,
      costMinor: r.cost,
      salvageMinor: r.salvage,
      usefulLifeMonths: r.life,
      disposedOn: r.disposed_at?.slice(0, 10) ?? null,
    },
    today,
  ),
});

@Injectable()
export class AssetsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(
    a: Actor,
    f: {
      q?: string;
      status?: string;
      itemId?: string;
      locationId?: string;
      assigneeId?: string;
      limit: number;
      offset: number;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const where = sql`where true
        ${f.q ? sql`and (a.tag_no ilike ${`%${f.q}%`} or i.name ilike ${`%${f.q}%`} or a.serial_no ilike ${`%${f.q}%`})` : sql``}
        ${f.status ? sql`and a.status = ${f.status}` : sql``}
        ${f.itemId ? sql`and a.item_id = ${f.itemId}` : sql``}
        ${f.locationId ? sql`and a.location_id = ${f.locationId}` : sql``}
        ${f.assigneeId ? sql`and a.assignee_id = ${f.assigneeId}` : sql``}`;
      const [t] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from assets a join inventory_items i on i.id = a.item_id ${where}`,
        )
      ).rows;
      const rows = (
        await tx.execute<AssetDbRow>(
          sql`${SELECT} ${where} order by a.tag_no limit ${f.limit} offset ${f.offset}`,
        )
      ).rows;
      const today = await todayFor(tx);
      return { total: t?.n ?? 0, rows: rows.map((r) => shape(r, today)) };
    });
  }

  private async one(tx: Tx, where: ReturnType<typeof sql>) {
    const [r] = (await tx.execute<AssetDbRow>(sql`${SELECT} where ${where}`)).rows;
    if (!r) throw new AppError('RESOURCE_NOT_FOUND');
    return shape(r, await todayFor(tx));
  }

  async detail(tx: Tx, id: string) {
    const asset = await this.one(tx, sql`a.id = ${id}`);
    const assignments = (
      await tx.execute<{
        id: string;
        to_kind: string;
        to_id: string;
        to_name: string | null;
        by: string;
        at: string;
        note: string | null;
        returned_at: string | null;
        returned_by: string | null;
        condition: string | null;
        return_note: string | null;
      }>(sql`select x.id, x.to_kind, x.to_id,
          coalesce(u.display_name, r.name, c.name) as to_name, b.display_name as by, x.assigned_at::text as at,
          x.note, x.returned_at::text, rb.display_name as returned_by, x.return_condition as condition, x.return_note
        from asset_assignments x join users b on b.id = x.assigned_by
        left join users rb on rb.id = x.returned_by
        left join users u on x.to_kind = 'staff' and u.id = x.to_id
        left join rooms r on x.to_kind = 'room' and r.id = x.to_id
        left join classes c on x.to_kind = 'class' and c.id = x.to_id
        where x.asset_id = ${id} order by x.assigned_at desc`)
    ).rows.map((r) => ({
      id: r.id,
      toKind: r.to_kind,
      toId: r.to_id,
      to: r.to_name,
      assignedBy: r.by,
      assignedAt: r.at,
      note: r.note,
      returnedAt: r.returned_at,
      returnedBy: r.returned_by,
      condition: r.condition,
      returnNote: r.return_note,
    }));
    const maintenance = (
      await tx.execute<{
        id: string;
        kind: string;
        description: string;
        supplier: string | null;
        cost: number | null;
        opened_at: string;
        by: string;
        closed_at: string | null;
        outcome: string | null;
      }>(sql`select m.id, m.kind, m.description, s.name as supplier, m.cost_minor as cost, m.opened_at::text,
          u.display_name as by, m.closed_at::text, m.outcome
        from asset_maintenance m join users u on u.id = m.opened_by left join suppliers s on s.id = m.supplier_id
        where m.asset_id = ${id} order by m.opened_at desc`)
    ).rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      description: r.description,
      supplier: r.supplier,
      costMinor: r.cost,
      openedAt: r.opened_at,
      openedBy: r.by,
      closedAt: r.closed_at,
      outcome: r.outcome,
    }));
    const events = (
      await tx.execute<{
        action: string;
        by: string | null;
        at: string;
        meta: Record<string, unknown> | null;
      }>(sql`
        select l.action, u.display_name as by, l.at::text, l.meta from audit_log l
        left join users u on u.id = l.actor_user_id
        where l.entity_type = 'asset' and l.entity_id = ${id} order by l.at desc limit 100`)
    ).rows;
    return { ...asset, assignments, maintenance, events };
  }

  get(a: Actor, id: string) {
    return this.tenant(a, (tx) => this.detail(tx, id));
  }

  /** The asset a scanned label points at (the QR holds a web address ending in the tag, or just the tag). */
  byScan(a: Actor, scanned: string) {
    return this.tenant(a, async (tx) => {
      const tag = assetTagFromScan(scanned);
      if (!tag) throw new AppError('RESOURCE_NOT_FOUND');
      const [r] = (
        await tx.execute<{ id: string }>(sql`select id from assets where tag_no = ${tag}`)
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      return this.detail(tx, r.id);
    });
  }

  /** Who or what an asset can be handed to: staff, rooms or classes the caller can see (for the assign picker). */
  holders(a: Actor, kind: AssigneeKind) {
    return this.tenant(a, async (tx) => {
      const q =
        kind === 'staff'
          ? sql`select u.id, u.display_name as name from memberships m join users u on u.id = m.user_id
              where m.institution_id = ${a.institutionId} and m.status = 'active'
                and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                  where mr.membership_id = m.id and r.key not in ('student', 'guardian'))
              order by lower(u.display_name) limit 1000`
          : kind === 'room'
            ? sql`select id, name from rooms order by lower(name) limit 1000`
            : sql`select c.id, c.name || ' · ' || s.name as name from classes c join sections s on s.id = c.section_id
                order by lower(c.name), lower(s.name) limit 1000`;
      return (await tx.execute<{ id: string; name: string }>(q)).rows;
    });
  }

  /** What a staff member holds right now. */
  mine(a: Actor) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<AssetDbRow>(
          sql`${SELECT} where a.assignee_kind = 'staff' and a.assignee_id = ${a.userId} order by a.tag_no`,
        )
      ).rows;
      const since = new Map(
        (
          await tx.execute<{
            asset_id: string;
            at: string;
          }>(sql`select asset_id, assigned_at::text as at
            from asset_assignments where returned_at is null and to_kind = 'staff' and to_id = ${a.userId}`)
        ).rows.map((r) => [r.asset_id, r.at]),
      );
      const today = await todayFor(tx);
      return rows.map((r) => ({ ...shape(r, today), assignedAt: since.get(r.id) ?? null }));
    });
  }

  /** The opening register: assets that already existed before Edura (a goods receipt makes them otherwise). */
  create(
    a: Actor,
    p: {
      itemId: string;
      locationId: string;
      purchaseDate: string;
      purchaseCostMinor: number;
      serials?: string[];
      count?: number;
      notes?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const item = await itemOf(tx, p.itemId);
      if (item.kind !== 'asset') throw new AppError('INVENTORY_WRONG_ITEM_KIND');
      if (item.archived) throw new AppError('INVENTORY_ARCHIVED');
      const place = await placeOf(tx, p.locationId);
      if (place.archived) throw new AppError('INVENTORY_ARCHIVED');
      const count = p.count ?? 1;
      if (p.serials?.length && p.serials.length !== count)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'serials', message: 'Give one serial number per asset, or none' },
        ]);
      const made = await createAssets(tx, a, {
        itemId: p.itemId,
        campusId: campusFor(a, place.campusId),
        locationId: place.id,
        purchaseDate: p.purchaseDate,
        purchaseCostMinor: p.purchaseCostMinor,
        usefulLifeMonths: item.usefulLifeMonths,
        salvageMinor: item.salvageMinor,
        count,
        serials: p.serials,
        notes: p.notes,
      });
      for (const m of made)
        await this.audit(tx, a, 'inventory.asset_added', 'asset', m.id, { tagNo: m.tagNo });
      return { assets: made };
    });
  }

  update(
    a: Actor,
    id: string,
    p: {
      serialNo?: string | null;
      notes?: string | null;
      locationId?: string;
      usefulLifeMonths?: number | null;
      salvageMinor?: number;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const asset = await lockAsset(tx, id);
      if (asset.status === 'disposed') throw new AppError('INVENTORY_ASSET_INVALID_TRANSITION');
      if (p.locationId) {
        const place = await placeOf(tx, p.locationId);
        if (place.campusId !== asset.campusId || place.archived)
          throw new AppError('RESOURCE_NOT_FOUND');
      }
      const has = (k: keyof typeof p) => (p[k] === undefined ? sql`false` : sql`true`);
      await tx.execute(sql`update assets set
        serial_no = case when ${has('serialNo')} then ${p.serialNo ?? null} else serial_no end,
        notes = case when ${has('notes')} then ${p.notes ?? null} else notes end,
        location_id = coalesce(${p.locationId ?? null}::uuid, location_id),
        useful_life_months = case when ${has('usefulLifeMonths')} then ${p.usefulLifeMonths ?? null}::smallint else useful_life_months end,
        salvage_minor = coalesce(${p.salvageMinor ?? null}::int, salvage_minor),
        updated_at = now() where id = ${id}`);
      await this.audit(tx, a, 'inventory.asset_changed', 'asset', id, p);
    });
  }

  assign(a: Actor, id: string, p: { toKind: AssigneeKind; toId: string; note?: string }) {
    return this.tenant(a, async (tx) => {
      const asset = await assignAsset(tx, a, id, p);
      await this.audit(tx, a, 'inventory.asset_assigned', 'asset', id, {
        tagNo: asset.tagNo,
        toKind: p.toKind,
        toId: p.toId,
      });
    });
  }

  return(
    a: Actor,
    id: string,
    p: { condition: 'good' | 'fair' | 'damaged'; note?: string; locationId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const asset = await returnAsset(tx, a, id, p);
      await this.audit(tx, a, 'inventory.asset_returned', 'asset', id, {
        tagNo: asset.tagNo,
        condition: p.condition,
      });
    });
  }

  startMaintenance(
    a: Actor,
    id: string,
    p: { kind: 'repair' | 'service' | 'inspection'; description: string; supplierId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const asset = await startMaintenance(tx, a, id, p);
      await this.audit(tx, a, 'inventory.maintenance_started', 'asset', id, {
        tagNo: asset.tagNo,
        kind: p.kind,
      });
    });
  }

  finishMaintenance(a: Actor, id: string, p: { outcome?: string; costMinor?: number }) {
    return this.tenant(a, async (tx) => {
      const asset = await finishMaintenance(tx, a, id, p);
      await this.audit(tx, a, 'inventory.maintenance_finished', 'asset', id, {
        tagNo: asset.tagNo,
      });
    });
  }

  /** What goes on the printed labels: tag and item (and place), for chosen assets or every live asset. */
  labels(a: Actor, ids?: string[]) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          id: string;
          tag: string;
          item: string;
          location: string | null;
          serial: string | null;
        }>(sql`
          select a.id, a.tag_no as tag, i.name as item, l.name as location, a.serial_no as serial
          from assets a join inventory_items i on i.id = a.item_id left join stock_locations l on l.id = a.location_id
          where a.status <> 'disposed' ${
            ids?.length
              ? sql`and a.id in (${sql.join(
                  ids.map((i) => sql`${i}`),
                  sql`, `,
                )})`
              : sql``
          }
          order by a.tag_no limit 500`)
      ).rows;
      return rows.map((r) => ({
        id: r.id,
        tagNo: r.tag,
        item: r.item,
        location: r.location,
        serialNo: r.serial,
      }));
    });
  }
}
