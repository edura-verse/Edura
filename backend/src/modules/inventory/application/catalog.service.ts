import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { campusFor, getSettings } from './shared.js';

export interface ItemInput {
  name: string;
  categoryId?: string | null;
  sku?: string | null;
  kind: 'consumable' | 'asset';
  unit: string;
  reorderLevel: number;
  unitCostMinor: number;
  usefulLifeMonths?: number | null;
  salvageMinor: number;
  notes?: string | null;
}

/** The catalog everything else points at: categories, items, places, suppliers, and the institute's inventory settings. */
@Injectable()
export class CatalogService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  // ── categories ──────────────────────────────────────────────────────────────
  categories(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ id: string; name: string; archived: boolean; items: number }>(sql`
          select c.id, c.name, c.archived_at is not null as archived,
            (select count(*)::int from inventory_items i where i.category_id = c.id and i.archived_at is null) as items
          from inventory_categories c order by lower(c.name)`)
        ).rows,
    );
  }
  addCategory(a: Actor, name: string) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ id: string }>(
          sql`insert into inventory_categories (institution_id, name) values (${a.institutionId}, ${name}) returning id`,
        )
      ).rows;
      await this.audit(tx, a, 'inventory.category_added', 'inventory_category', r?.id, { name });
      return { id: r?.id as string };
    });
  }
  updateCategory(a: Actor, id: string, p: { name?: string; archived?: boolean }) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`update inventory_categories set
        name = coalesce(${p.name ?? null}, name),
        archived_at = case when ${p.archived ?? null}::boolean is null then archived_at
          when ${p.archived ?? null}::boolean then coalesce(archived_at, now()) else null end
        where id = ${id}`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'inventory.category_changed', 'inventory_category', id, p);
    });
  }

  // ── items ───────────────────────────────────────────────────────────────────
  items(
    a: Actor,
    f: {
      q?: string;
      categoryId?: string;
      kind?: string;
      low?: boolean;
      archived?: boolean;
      limit: number;
      offset: number;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const where = sql`where ${f.archived ? sql`true` : sql`i.archived_at is null`}
        ${f.q ? sql`and (i.name ilike ${`%${f.q}%`} or i.sku ilike ${`%${f.q}%`})` : sql``}
        ${f.categoryId ? sql`and i.category_id = ${f.categoryId}` : sql``}
        ${f.kind ? sql`and i.kind = ${f.kind}` : sql``}`;
      // On hand is what the caller can see: one campus inside a campus, all of them at organization level.
      const base = sql`from inventory_items i left join inventory_categories c on c.id = i.category_id
        left join lateral (select coalesce(sum(s.qty), 0)::int as qty from stock_levels s where s.item_id = i.id) st on true
        left join lateral (select count(*)::int as n from assets x where x.item_id = i.id and x.status <> 'disposed') ac on true
        ${where}
        ${f.low ? sql`and i.kind = 'consumable' and i.reorder_level > 0 and st.qty <= i.reorder_level` : sql``}`;
      const [t] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n ${base}`)).rows;
      const rows = (
        await tx.execute<{
          id: string;
          name: string;
          sku: string | null;
          kind: string;
          unit: string;
          category_id: string | null;
          category: string | null;
          reorder: number;
          cost: number;
          life: number | null;
          salvage: number;
          notes: string | null;
          archived: boolean;
          on_hand: number;
          assets: number;
        }>(sql`select i.id, i.name, i.sku, i.kind, i.unit, i.category_id, c.name as category,
            i.reorder_level as reorder, i.unit_cost_minor as cost, i.useful_life_months as life,
            i.salvage_minor as salvage, i.notes, i.archived_at is not null as archived,
            st.qty as on_hand, ac.n as assets
          ${base} order by lower(i.name) limit ${f.limit} offset ${f.offset}`)
      ).rows;
      return {
        total: t?.n ?? 0,
        rows: rows.map((r) => ({
          id: r.id,
          name: r.name,
          sku: r.sku,
          kind: r.kind,
          unit: r.unit,
          categoryId: r.category_id,
          category: r.category,
          reorderLevel: r.reorder,
          unitCostMinor: r.cost,
          usefulLifeMonths: r.life,
          salvageMinor: r.salvage,
          notes: r.notes,
          archived: r.archived,
          onHand: r.kind === 'consumable' ? r.on_hand : r.assets,
          low: r.kind === 'consumable' && r.reorder > 0 && r.on_hand <= r.reorder,
        })),
      };
    });
  }

  item(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [i] = (
        await tx.execute<{
          id: string;
          name: string;
          sku: string | null;
          kind: string;
          unit: string;
          category_id: string | null;
          reorder: number;
          cost: number;
          life: number | null;
          salvage: number;
          notes: string | null;
          archived: boolean;
        }>(sql`select id, name, sku, kind, unit, category_id, reorder_level as reorder, unit_cost_minor as cost,
            useful_life_months as life, salvage_minor as salvage, notes, archived_at is not null as archived
          from inventory_items where id = ${id}`)
      ).rows;
      if (!i) throw new AppError('RESOURCE_NOT_FOUND');
      const levels = (
        await tx.execute<{ location_id: string; location: string; qty: number }>(sql`
          select s.location_id, l.name as location, s.qty from stock_levels s
          join stock_locations l on l.id = s.location_id where s.item_id = ${id} order by l.name`)
      ).rows.map((r) => ({ locationId: r.location_id, location: r.location, qty: r.qty }));
      return {
        id: i.id,
        name: i.name,
        sku: i.sku,
        kind: i.kind,
        unit: i.unit,
        categoryId: i.category_id,
        reorderLevel: i.reorder,
        unitCostMinor: i.cost,
        usefulLifeMonths: i.life,
        salvageMinor: i.salvage,
        notes: i.notes,
        archived: i.archived,
        levels,
      };
    });
  }

  addItem(a: Actor, p: ItemInput) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into inventory_items (institution_id, category_id, name, sku, kind, unit, reorder_level,
            unit_cost_minor, useful_life_months, salvage_minor, notes)
          values (${a.institutionId}, ${p.categoryId ?? null}, ${p.name}, ${p.sku ?? null}, ${p.kind}, ${p.unit},
            ${p.reorderLevel}, ${p.unitCostMinor}, ${p.kind === 'asset' ? (p.usefulLifeMonths ?? null) : null},
            ${p.kind === 'asset' ? p.salvageMinor : 0}, ${p.notes ?? null}) returning id`)
      ).rows;
      await this.audit(tx, a, 'inventory.item_added', 'inventory_item', r?.id, {
        name: p.name,
        kind: p.kind,
      });
      return { id: r?.id as string };
    });
  }

  updateItem(a: Actor, id: string, p: Partial<ItemInput> & { archived?: boolean }) {
    return this.tenant(a, async (tx) => {
      const has = (k: keyof typeof p) => (p[k] === undefined ? sql`false` : sql`true`);
      const r = await tx.execute(sql`update inventory_items set
        name = case when ${has('name')} then ${p.name ?? null} else name end,
        category_id = case when ${has('categoryId')} then ${p.categoryId ?? null}::uuid else category_id end,
        sku = case when ${has('sku')} then ${p.sku ?? null} else sku end,
        unit = case when ${has('unit')} then ${p.unit ?? null} else unit end,
        reorder_level = case when ${has('reorderLevel')} then ${p.reorderLevel ?? null} else reorder_level end,
        unit_cost_minor = case when ${has('unitCostMinor')} then ${p.unitCostMinor ?? null} else unit_cost_minor end,
        useful_life_months = case when ${has('usefulLifeMonths')} and kind = 'asset' then ${p.usefulLifeMonths ?? null}::smallint else useful_life_months end,
        salvage_minor = case when ${has('salvageMinor')} and kind = 'asset' then ${p.salvageMinor ?? null} else salvage_minor end,
        notes = case when ${has('notes')} then ${p.notes ?? null} else notes end,
        archived_at = case when ${p.archived ?? null}::boolean is null then archived_at
          when ${p.archived ?? null}::boolean then coalesce(archived_at, now()) else null end
        where id = ${id}`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'inventory.item_changed', 'inventory_item', id, p);
    });
  }

  // ── places ──────────────────────────────────────────────────────────────────
  locations(a: Actor, includeArchived = false) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          kind: string;
          campus_id: string;
          archived: boolean;
          items: number;
          assets: number;
        }>(sql`select l.id, l.name, l.kind, l.campus_id, l.archived_at is not null as archived,
            (select count(*)::int from stock_levels s where s.location_id = l.id and s.qty <> 0) as items,
            (select count(*)::int from assets x where x.location_id = l.id and x.status <> 'disposed') as assets
          from stock_locations l ${includeArchived ? sql`` : sql`where l.archived_at is null`} order by lower(l.name)`)
      ).rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        campusId: r.campus_id,
        archived: r.archived,
        items: r.items,
        assets: r.assets,
      })),
    );
  }
  addLocation(a: Actor, p: { name: string; kind: string; campusId?: string }) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into stock_locations (institution_id, campus_id, name, kind)
          values (${a.institutionId}, ${campusFor(a, p.campusId)}, ${p.name}, ${p.kind}) returning id`)
      ).rows;
      await this.audit(tx, a, 'inventory.location_added', 'stock_location', r?.id, {
        name: p.name,
      });
      return { id: r?.id as string };
    });
  }
  updateLocation(a: Actor, id: string, p: { name?: string; kind?: string; archived?: boolean }) {
    return this.tenant(a, async (tx) => {
      if (p.archived) {
        const [busy] = (
          await tx.execute<{ n: number }>(sql`select (
            (select count(*) from stock_levels where location_id = ${id} and qty <> 0) +
            (select count(*) from assets where location_id = ${id} and status <> 'disposed'))::int as n`)
        ).rows;
        if (busy?.n) throw new AppError('RESOURCE_CONFLICT', 'Move its stock and assets out first');
      }
      const r = await tx.execute(sql`update stock_locations set
        name = coalesce(${p.name ?? null}, name), kind = coalesce(${p.kind ?? null}, kind),
        archived_at = case when ${p.archived ?? null}::boolean is null then archived_at
          when ${p.archived ?? null}::boolean then coalesce(archived_at, now()) else null end
        where id = ${id}`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'inventory.location_changed', 'stock_location', id, p);
    });
  }

  // ── suppliers ───────────────────────────────────────────────────────────────
  suppliers(a: Actor, includeArchived = false) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          contact_name: string | null;
          phone: string | null;
          email: string | null;
          address: string | null;
          notes: string | null;
          archived: boolean;
          open_pos: number;
        }>(sql`select s.id, s.name, s.contact_name, s.phone, s.email, s.address, s.notes,
            s.archived_at is not null as archived,
            (select count(*)::int from purchase_orders p where p.supplier_id = s.id
               and p.status in ('pending_approval', 'approved', 'ordered', 'partially_received')) as open_pos
          from suppliers s ${includeArchived ? sql`` : sql`where s.archived_at is null`} order by lower(s.name)`)
      ).rows.map((r) => ({
        id: r.id,
        name: r.name,
        contactName: r.contact_name,
        phone: r.phone,
        email: r.email,
        address: r.address,
        notes: r.notes,
        archived: r.archived,
        openPurchaseOrders: r.open_pos,
      })),
    );
  }
  addSupplier(
    a: Actor,
    p: {
      name: string;
      contactName?: string;
      phone?: string;
      email?: string;
      address?: string;
      notes?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into suppliers (institution_id, name, contact_name, phone, email, address, notes)
          values (${a.institutionId}, ${p.name}, ${p.contactName ?? null}, ${p.phone ?? null}, ${p.email ?? null},
            ${p.address ?? null}, ${p.notes ?? null}) returning id`)
      ).rows;
      await this.audit(tx, a, 'inventory.supplier_added', 'supplier', r?.id, { name: p.name });
      return { id: r?.id as string };
    });
  }
  updateSupplier(
    a: Actor,
    id: string,
    p: {
      name?: string;
      contactName?: string | null;
      phone?: string | null;
      email?: string | null;
      address?: string | null;
      notes?: string | null;
      archived?: boolean;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const has = (k: keyof typeof p) => (p[k] === undefined ? sql`false` : sql`true`);
      const r = await tx.execute(sql`update suppliers set
        name = case when ${has('name')} then ${p.name ?? null} else name end,
        contact_name = case when ${has('contactName')} then ${p.contactName ?? null} else contact_name end,
        phone = case when ${has('phone')} then ${p.phone ?? null} else phone end,
        email = case when ${has('email')} then ${p.email ?? null} else email end,
        address = case when ${has('address')} then ${p.address ?? null} else address end,
        notes = case when ${has('notes')} then ${p.notes ?? null} else notes end,
        archived_at = case when ${p.archived ?? null}::boolean is null then archived_at
          when ${p.archived ?? null}::boolean then coalesce(archived_at, now()) else null end
        where id = ${id}`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'inventory.supplier_changed', 'supplier', id, p);
    });
  }

  // ── settings ────────────────────────────────────────────────────────────────
  settings(a: Actor) {
    return this.tenant(a, (tx) => getSettings(tx, a.institutionId));
  }
  /**
   * Institute-wide, so it runs at organization level whichever campus the caller is in: turning
   * negative stock off has to look at (and flip) every campus's levels, not just the current one.
   */
  updateSettings(
    a: Actor,
    p: {
      allowNegativeStock?: boolean;
      poApprovalThresholdMinor?: number | null;
      assetTagPrefix?: string;
      lowStockAlerts?: boolean;
    },
  ) {
    return this.db.withTenant(tenantCtx({ ...a, campus: ALL_CAMPUSES }), async (tx) => {
      const before = await getSettings(tx, a.institutionId);
      if (p.allowNegativeStock === false) {
        const [neg] = (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from stock_levels where qty < 0`,
          )
        ).rows;
        if (neg?.n) throw new AppError('INVENTORY_NEGATIVE_STOCK_IN_USE');
      }
      await tx.execute(sql`update inventory_settings set
        allow_negative_stock = coalesce(${p.allowNegativeStock ?? null}, allow_negative_stock),
        po_approval_threshold_minor = case when ${p.poApprovalThresholdMinor === undefined} then po_approval_threshold_minor else ${p.poApprovalThresholdMinor ?? null}::int end,
        asset_tag_prefix = coalesce(${p.assetTagPrefix ?? null}, asset_tag_prefix),
        low_stock_alerts = coalesce(${p.lowStockAlerts ?? null}, low_stock_alerts),
        updated_at = now()
        where institution_id = ${a.institutionId}`);
      if (p.allowNegativeStock !== undefined && p.allowNegativeStock !== before.allowNegativeStock)
        await tx.execute(sql`update stock_levels set allow_negative = ${p.allowNegativeStock}`);
      await this.audit(
        tx,
        a,
        'inventory.settings_changed',
        'inventory_settings',
        a.institutionId,
        p,
      );
      return getSettings(tx, a.institutionId);
    });
  }
}
