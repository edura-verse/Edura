import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

export interface Settings {
  allowNegativeStock: boolean;
  poApprovalThresholdMinor: number | null;
  assetTagPrefix: string;
  lowStockAlerts: boolean;
}

/** The institute's inventory settings (made with defaults on first use). */
export async function getSettings(tx: Tx, institutionId: string): Promise<Settings> {
  await tx.execute(
    sql`insert into inventory_settings (institution_id) values (${institutionId}) on conflict do nothing`,
  );
  const [r] = (
    await tx.execute<{
      neg: boolean;
      thr: number | null;
      prefix: string;
      alerts: boolean;
    }>(sql`select allow_negative_stock as neg, po_approval_threshold_minor as thr,
        asset_tag_prefix as prefix, low_stock_alerts as alerts
      from inventory_settings where institution_id = ${institutionId}`)
  ).rows;
  if (!r) throw new AppError('INTERNAL_ERROR');
  return {
    allowNegativeStock: r.neg,
    poApprovalThresholdMinor: r.thr,
    assetTagPrefix: r.prefix,
    lowStockAlerts: r.alerts,
  };
}

/**
 * Takes `n` numbers from an institute sequence ('asset_tag' | 'po' | 'grn') and returns the first.
 * It runs in the caller's transaction, so a rolled-back write gives its numbers back (no gaps), and
 * two writers take turns on the counter row.
 */
export async function nextCounter(
  tx: Tx,
  institutionId: string,
  key: 'asset_tag' | 'po' | 'grn',
  n = 1,
): Promise<number> {
  const [r] = (
    await tx.execute<{ first: number }>(sql`
      insert into inventory_counters (institution_id, key, next) values (${institutionId}, ${key}, ${1 + n})
      on conflict (institution_id, key) do update set next = inventory_counters.next + ${n}
      returning next - ${n} as first`)
  ).rows;
  if (!r) throw new AppError('INTERNAL_ERROR');
  return r.first;
}

export interface Place {
  id: string;
  campusId: string;
  name: string;
  archived: boolean;
}

/** A stock location the caller can see (RLS hides other campuses). */
export async function placeOf(tx: Tx, locationId: string, opts: { forUpdate?: boolean } = {}) {
  const [r] = (
    await tx.execute<{ id: string; campus: string; name: string; archived: boolean }>(sql`
      select id, campus_id as campus, name, archived_at is not null as archived
      from stock_locations where id = ${locationId} ${opts.forUpdate ? sql`for share` : sql``}`)
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  return { id: r.id, campusId: r.campus, name: r.name, archived: r.archived } satisfies Place;
}

export interface ItemRow {
  id: string;
  name: string;
  kind: 'consumable' | 'asset';
  unit: string;
  archived: boolean;
  unitCostMinor: number;
  usefulLifeMonths: number | null;
  salvageMinor: number;
}
export async function itemOf(tx: Tx, itemId: string): Promise<ItemRow> {
  const [r] = (
    await tx.execute<{
      id: string;
      name: string;
      kind: 'consumable' | 'asset';
      unit: string;
      archived: boolean;
      cost: number;
      life: number | null;
      salvage: number;
    }>(sql`select id, name, kind, unit, archived_at is not null as archived, unit_cost_minor as cost,
        useful_life_months as life, salvage_minor as salvage from inventory_items where id = ${itemId}`)
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    unit: r.unit,
    archived: r.archived,
    unitCostMinor: r.cost,
    usefulLifeMonths: r.life,
    salvageMinor: r.salvage,
  };
}

/** The campus a new row belongs to: the one named, else the one the session is in (organization level must name one). */
export function campusFor(actor: Actor, preferred?: string | null): string {
  if (preferred) return preferred;
  if ('campusId' in actor.campus) return actor.campus.campusId;
  throw new AppError('CAMPUS_NOT_SELECTED');
}

/** Average cost of one unit, weighted over every receipt; the item's starting price while nothing was received. */
export async function averageCost(tx: Tx, itemId: string, fallback: number): Promise<number> {
  const [r] = (
    await tx.execute<{ avg: number | null }>(sql`
      select round(sum(qty_delta::bigint * unit_cost_minor)::numeric / nullif(sum(qty_delta), 0))::int as avg
      from stock_movements where item_id = ${itemId} and kind = 'receipt'`)
  ).rows;
  return r?.avg ?? fallback;
}

/** `${kind} ${noun}` style label of a thing for audit text. */
export const money = (minor: number) =>
  (minor / 100).toLocaleString('en-PK', { minimumFractionDigits: 2 });
