import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { averageCost, getSettings, itemOf, placeOf } from './shared.js';

/**
 * Counted stock. Every change is ONE appended stock_movements row plus the matching stock_levels
 * change, in the caller's transaction (so both happen or neither). Concurrent writers take turns on
 * the level row: the UPDATE only succeeds while the stock is there, and the CHECK on the table is
 * the backstop under it.
 */

interface Movement {
  campusId: string;
  kind: 'receipt' | 'issue' | 'transfer_out' | 'transfer_in' | 'adjustment' | 'write_off';
  itemId: string;
  locationId: string;
  qtyDelta: number;
  unitCostMinor: number;
  refKind?: string | null;
  refId?: string | null;
  transferId?: string | null;
  note?: string | null;
  idempotencyKey?: string | null;
}

/** Appends a movement. null = the idempotency key was already used (a repeat of an earlier request). */
export async function insertMovement(tx: Tx, a: Actor, m: Movement): Promise<string | null> {
  const r = await tx.execute<{ id: string }>(sql`
    insert into stock_movements (institution_id, campus_id, kind, item_id, location_id, qty_delta,
      unit_cost_minor, ref_kind, ref_id, transfer_id, note, idempotency_key, created_by)
    values (${a.institutionId}, ${m.campusId}, ${m.kind}, ${m.itemId}, ${m.locationId}, ${m.qtyDelta},
      ${m.unitCostMinor}, ${m.refKind ?? null}, ${m.refId ?? null}, ${m.transferId ?? null},
      ${m.note ?? null}, ${m.idempotencyKey ?? null}, ${a.userId})
    on conflict (institution_id, idempotency_key) do nothing
    returning id`);
  return r.rows[0]?.id ?? null;
}

async function ensureLevel(
  tx: Tx,
  a: Actor,
  campusId: string,
  itemId: string,
  locationId: string,
  allowNegative: boolean,
) {
  await tx.execute(sql`
    insert into stock_levels (institution_id, campus_id, item_id, location_id, qty, allow_negative)
    values (${a.institutionId}, ${campusId}, ${itemId}, ${locationId}, 0, ${allowNegative})
    on conflict (item_id, location_id) do nothing`);
}

/**
 * Adds `delta` to the level. Returns the new quantity, or null when it would take counted stock
 * below zero (and the institute does not allow that). The row lock makes concurrent callers queue.
 */
export async function bumpLevel(
  tx: Tx,
  a: Actor,
  p: {
    campusId: string;
    itemId: string;
    locationId: string;
    delta: number;
    allowNegative: boolean;
  },
): Promise<number | null> {
  await ensureLevel(tx, a, p.campusId, p.itemId, p.locationId, p.allowNegative);
  const r = await tx.execute<{ qty: number }>(sql`
    update stock_levels set qty = qty + ${p.delta}, updated_at = now()
    where item_id = ${p.itemId} and location_id = ${p.locationId} and (qty + ${p.delta} >= 0 or allow_negative)
    returning qty`);
  return r.rows[0]?.qty ?? null;
}

async function levelNow(tx: Tx, itemId: string, locationId: string): Promise<number> {
  const [r] = (
    await tx.execute<{ qty: number }>(
      sql`select qty from stock_levels where item_id = ${itemId} and location_id = ${locationId}`,
    )
  ).rows;
  return r?.qty ?? 0;
}

async function countedItem(tx: Tx, itemId: string) {
  const item = await itemOf(tx, itemId);
  if (item.kind !== 'consumable') throw new AppError('INVENTORY_WRONG_ITEM_KIND');
  if (item.archived) throw new AppError('INVENTORY_ARCHIVED');
  return item;
}
async function openPlace(tx: Tx, locationId: string) {
  const p = await placeOf(tx, locationId);
  if (p.archived) throw new AppError('INVENTORY_ARCHIVED');
  return p;
}

/** Stock arriving (a goods receipt line, or opening stock). */
export async function receiveStock(
  tx: Tx,
  a: Actor,
  p: {
    itemId: string;
    locationId: string;
    qty: number;
    unitCostMinor: number;
    refKind?: string;
    refId?: string;
    note?: string;
    idempotencyKey?: string;
  },
) {
  await countedItem(tx, p.itemId);
  const place = await openPlace(tx, p.locationId);
  const settings = await getSettings(tx, a.institutionId);
  const id = await insertMovement(tx, a, {
    campusId: place.campusId,
    kind: 'receipt',
    itemId: p.itemId,
    locationId: p.locationId,
    qtyDelta: p.qty,
    unitCostMinor: p.unitCostMinor,
    refKind: p.refKind,
    refId: p.refId,
    note: p.note,
    idempotencyKey: p.idempotencyKey,
  });
  if (!id) return { movementId: null, replayed: true };
  const qtyAfter = await bumpLevel(tx, a, {
    campusId: place.campusId,
    itemId: p.itemId,
    locationId: p.locationId,
    delta: p.qty,
    allowNegative: settings.allowNegativeStock,
  });
  return { movementId: id, qtyAfter, replayed: false };
}

export async function issueStock(
  tx: Tx,
  a: Actor,
  p: {
    itemId: string;
    locationId: string;
    qty: number;
    note?: string;
    idempotencyKey?: string;
    refKind?: string;
    refId?: string;
  },
) {
  const item = await countedItem(tx, p.itemId);
  const place = await openPlace(tx, p.locationId);
  const settings = await getSettings(tx, a.institutionId);
  const cost = await averageCost(tx, p.itemId, item.unitCostMinor);
  // The movement goes in first: a repeated idempotency key stops here, before any stock moves.
  const id = await insertMovement(tx, a, {
    campusId: place.campusId,
    kind: 'issue',
    itemId: p.itemId,
    locationId: p.locationId,
    qtyDelta: -p.qty,
    unitCostMinor: cost,
    refKind: p.refKind,
    refId: p.refId,
    note: p.note,
    idempotencyKey: p.idempotencyKey,
  });
  if (!id)
    return {
      movementId: null,
      qtyAfter: await levelNow(tx, p.itemId, p.locationId),
      replayed: true,
    };
  const qtyAfter = await bumpLevel(tx, a, {
    campusId: place.campusId,
    itemId: p.itemId,
    locationId: p.locationId,
    delta: -p.qty,
    allowNegative: settings.allowNegativeStock,
  });
  if (qtyAfter === null)
    throw new AppError('INVENTORY_INSUFFICIENT_STOCK', {
      available: await levelNow(tx, p.itemId, p.locationId),
      requested: p.qty,
    });
  return { movementId: id, qtyAfter, replayed: false };
}

/** Moves stock between two places in one transaction: both legs are written, or neither. */
export async function transferStock(
  tx: Tx,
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
  if (p.fromLocationId === p.toLocationId)
    throw invalid('toLocationId', 'Choose a different place to move it to');
  const item = await countedItem(tx, p.itemId);
  const from = await openPlace(tx, p.fromLocationId);
  const to = await openPlace(tx, p.toLocationId);
  const settings = await getSettings(tx, a.institutionId);
  // Both level rows are created and locked in one fixed order, so two opposite transfers cannot deadlock.
  const ordered = [from, to].sort((x, y) => (x.id < y.id ? -1 : 1));
  for (const loc of ordered)
    await ensureLevel(tx, a, loc.campusId, p.itemId, loc.id, settings.allowNegativeStock);
  await tx.execute(sql`select 1 from stock_levels where item_id = ${p.itemId}
    and location_id in (${from.id}, ${to.id}) order by location_id for update`);
  const cost = await averageCost(tx, p.itemId, item.unitCostMinor);
  const transferId = randomUUID();
  const out = await insertMovement(tx, a, {
    campusId: from.campusId,
    kind: 'transfer_out',
    itemId: p.itemId,
    locationId: from.id,
    qtyDelta: -p.qty,
    unitCostMinor: cost,
    transferId,
    refKind: 'transfer',
    refId: transferId,
    note: p.note,
    idempotencyKey: p.idempotencyKey,
  });
  if (!out) return { transferId: null, replayed: true };
  const left = await bumpLevel(tx, a, {
    campusId: from.campusId,
    itemId: p.itemId,
    locationId: from.id,
    delta: -p.qty,
    allowNegative: settings.allowNegativeStock,
  });
  if (left === null)
    throw new AppError('INVENTORY_INSUFFICIENT_STOCK', {
      available: await levelNow(tx, p.itemId, from.id),
      requested: p.qty,
    });
  await insertMovement(tx, a, {
    campusId: to.campusId,
    kind: 'transfer_in',
    itemId: p.itemId,
    locationId: to.id,
    qtyDelta: p.qty,
    unitCostMinor: cost,
    transferId,
    refKind: 'transfer',
    refId: transferId,
    note: p.note,
  });
  await bumpLevel(tx, a, {
    campusId: to.campusId,
    itemId: p.itemId,
    locationId: to.id,
    delta: p.qty,
    allowNegative: settings.allowNegativeStock,
  });
  return { transferId, replayed: false };
}

/**
 * A stock count: what was physically counted at one place. Each line becomes an `adjustment`
 * movement for the difference from what the system held (no row when they agree).
 */
export async function countStock(
  tx: Tx,
  a: Actor,
  p: {
    locationId: string;
    lines: { itemId: string; countedQty: number }[];
    note?: string;
    idempotencyKey?: string;
  },
) {
  const place = await openPlace(tx, p.locationId);
  const settings = await getSettings(tx, a.institutionId);
  const seen = new Set<string>();
  const out: { itemId: string; before: number; counted: number; delta: number }[] = [];
  for (const line of [...p.lines].sort((x, y) => (x.itemId < y.itemId ? -1 : 1))) {
    if (seen.has(line.itemId)) throw invalid('lines', 'An item appears twice in the count');
    seen.add(line.itemId);
    const item = await countedItem(tx, line.itemId);
    await ensureLevel(tx, a, place.campusId, line.itemId, place.id, settings.allowNegativeStock);
    const [lv] = (
      await tx.execute<{ qty: number }>(sql`select qty from stock_levels
        where item_id = ${line.itemId} and location_id = ${place.id} for update`)
    ).rows;
    const before = lv?.qty ?? 0;
    const delta = line.countedQty - before;
    out.push({ itemId: line.itemId, before, counted: line.countedQty, delta });
    if (delta === 0) continue;
    const id = await insertMovement(tx, a, {
      campusId: place.campusId,
      kind: 'adjustment',
      itemId: line.itemId,
      locationId: place.id,
      qtyDelta: delta,
      unitCostMinor: await averageCost(tx, line.itemId, item.unitCostMinor),
      refKind: 'count',
      note: p.note ?? 'Stock count',
      idempotencyKey: p.idempotencyKey ? `${p.idempotencyKey}:${line.itemId}` : null,
    });
    if (!id) continue; // this line of the same count was already recorded
    await tx.execute(sql`update stock_levels set qty = ${line.countedQty}, updated_at = now()
      where item_id = ${line.itemId} and location_id = ${place.id}`);
  }
  return out;
}

/** Stock taken off the books after an approved write-off. */
export async function writeOffStock(
  tx: Tx,
  a: Actor,
  p: { itemId: string; locationId: string; qty: number; writeOffId: string; note: string },
) {
  const item = await countedItem(tx, p.itemId);
  const place = await placeOf(tx, p.locationId);
  const settings = await getSettings(tx, a.institutionId);
  const id = await insertMovement(tx, a, {
    campusId: place.campusId,
    kind: 'write_off',
    itemId: p.itemId,
    locationId: p.locationId,
    qtyDelta: -p.qty,
    unitCostMinor: await averageCost(tx, p.itemId, item.unitCostMinor),
    refKind: 'write_off',
    refId: p.writeOffId,
    note: p.note,
  });
  const left = await bumpLevel(tx, a, {
    campusId: place.campusId,
    itemId: p.itemId,
    locationId: p.locationId,
    delta: -p.qty,
    allowNegative: settings.allowNegativeStock,
  });
  if (left === null)
    throw new AppError('INVENTORY_INSUFFICIENT_STOCK', {
      available: await levelNow(tx, p.itemId, p.locationId),
      requested: p.qty,
    });
  return id;
}
