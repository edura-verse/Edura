import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { createAssets } from './asset-ops.js';
import { itemOf, nextCounter, placeOf } from './shared.js';
import { receiveStock } from './stock-ops.js';

export type PoStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'ordered'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export const poNumber = (n: number) => `PO-${String(n).padStart(5, '0')}`;
export const grnNumber = (n: number) => `GRN-${String(n).padStart(5, '0')}`;

/** Hands back a number taken from a sequence in this same transaction (a repeated request found its first answer). */
export async function releaseCounter(
  tx: Tx,
  institutionId: string,
  key: 'asset_tag' | 'po' | 'grn',
  n = 1,
) {
  await tx.execute(
    sql`update inventory_counters set next = next - ${n} where institution_id = ${institutionId} and key = ${key}`,
  );
}

export interface PoRow {
  id: string;
  campusId: string;
  poNo: string;
  status: PoStatus;
  supplierId: string;
  requisitionId: string | null;
  deliverToLocationId: string | null;
  createdBy: string;
}

export async function lockPo(tx: Tx, id: string): Promise<PoRow> {
  const [r] = (
    await tx.execute<{
      id: string;
      campus: string;
      po_no: string;
      status: PoStatus;
      supplier: string;
      req: string | null;
      loc: string | null;
      by: string;
    }>(sql`select id, campus_id as campus, po_no, status, supplier_id as supplier, requisition_id as req,
        deliver_to_location_id as loc, created_by as by from purchase_orders where id = ${id} for update`)
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  return {
    id: r.id,
    campusId: r.campus,
    poNo: r.po_no,
    status: r.status,
    supplierId: r.supplier,
    requisitionId: r.req,
    deliverToLocationId: r.loc,
    createdBy: r.by,
  };
}

export async function poTotal(tx: Tx, poId: string): Promise<number> {
  const [r] = (
    await tx.execute<{ t: string }>(
      sql`select coalesce(sum(qty::bigint * unit_cost_minor), 0)::text as t from purchase_order_lines where po_id = ${poId}`,
    )
  ).rows;
  return Number(r?.t ?? 0);
}

export interface PoLineInput {
  itemId: string;
  qty: number;
  unitCostMinor: number;
}

async function writeLines(tx: Tx, a: Actor, poId: string, campusId: string, lines: PoLineInput[]) {
  const items = new Set<string>();
  for (const l of lines) {
    if (items.has(l.itemId))
      throw invalid('lines', 'An item appears twice; raise its quantity instead');
    items.add(l.itemId);
    const item = await itemOf(tx, l.itemId);
    if (item.archived) throw new AppError('INVENTORY_ARCHIVED');
    await tx.execute(sql`insert into purchase_order_lines (institution_id, campus_id, po_id, item_id, qty, unit_cost_minor)
      values (${a.institutionId}, ${campusId}, ${poId}, ${l.itemId}, ${l.qty}, ${l.unitCostMinor})`);
  }
}

async function assertSupplier(tx: Tx, supplierId: string) {
  const [s] = (
    await tx.execute<{ archived: boolean }>(
      sql`select archived_at is not null as archived from suppliers where id = ${supplierId}`,
    )
  ).rows;
  if (!s) throw new AppError('RESOURCE_NOT_FOUND');
  if (s.archived) throw new AppError('INVENTORY_ARCHIVED');
}

/** A new draft purchase order. A repeated idempotency key returns the first one (and gives its number back). */
export async function createPo(
  tx: Tx,
  a: Actor,
  p: {
    supplierId: string;
    campusId: string;
    requisitionId?: string | null;
    deliverToLocationId?: string | null;
    expectedOn?: string | null;
    notes?: string | null;
    lines: PoLineInput[];
    idempotencyKey?: string;
  },
): Promise<{ id: string; poNo: string; replayed: boolean }> {
  await assertSupplier(tx, p.supplierId);
  if (p.deliverToLocationId) {
    const place = await placeOf(tx, p.deliverToLocationId);
    if (place.campusId !== p.campusId || place.archived) throw new AppError('RESOURCE_NOT_FOUND');
  }
  // Take the number first: two repeats of one request queue here, so the second sees the first's row.
  const no = await nextCounter(tx, a.institutionId, 'po');
  if (p.idempotencyKey) {
    const [dup] = (
      await tx.execute<{ id: string; po_no: string }>(
        sql`select id, po_no from purchase_orders where idempotency_key = ${p.idempotencyKey}`,
      )
    ).rows;
    if (dup) {
      await releaseCounter(tx, a.institutionId, 'po');
      return { id: dup.id, poNo: dup.po_no, replayed: true };
    }
  }
  const [r] = (
    await tx.execute<{ id: string }>(sql`
      insert into purchase_orders (institution_id, campus_id, po_no, supplier_id, requisition_id,
        deliver_to_location_id, expected_on, notes, idempotency_key, created_by)
      values (${a.institutionId}, ${p.campusId}, ${poNumber(no)}, ${p.supplierId}, ${p.requisitionId ?? null},
        ${p.deliverToLocationId ?? null}, ${p.expectedOn ?? null}, ${p.notes ?? null},
        ${p.idempotencyKey ?? null}, ${a.userId}) returning id`)
  ).rows;
  const id = r?.id as string;
  await writeLines(tx, a, id, p.campusId, p.lines);
  return { id, poNo: poNumber(no), replayed: false };
}

/** Replaces a draft's contents. */
export async function replacePo(
  tx: Tx,
  a: Actor,
  id: string,
  p: {
    supplierId?: string;
    deliverToLocationId?: string | null;
    expectedOn?: string | null;
    notes?: string | null;
    lines?: PoLineInput[];
  },
) {
  const po = await lockPo(tx, id);
  if (po.status !== 'draft') throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
  if (p.supplierId) await assertSupplier(tx, p.supplierId);
  if (p.deliverToLocationId) {
    const place = await placeOf(tx, p.deliverToLocationId);
    if (place.campusId !== po.campusId || place.archived) throw new AppError('RESOURCE_NOT_FOUND');
  }
  await tx.execute(sql`update purchase_orders set
    supplier_id = coalesce(${p.supplierId ?? null}, supplier_id),
    deliver_to_location_id = case when ${p.deliverToLocationId === undefined} then deliver_to_location_id else ${p.deliverToLocationId ?? null}::uuid end,
    expected_on = case when ${p.expectedOn === undefined} then expected_on else ${p.expectedOn ?? null}::date end,
    notes = case when ${p.notes === undefined} then notes else ${p.notes ?? null} end,
    updated_at = now() where id = ${id}`);
  if (p.lines) {
    await tx.execute(sql`delete from purchase_order_lines where po_id = ${id}`);
    await writeLines(tx, a, id, po.campusId, p.lines);
  }
  return po;
}

export async function setPoStatus(tx: Tx, id: string, status: PoStatus) {
  await tx.execute(sql`update purchase_orders set status = ${status}, updated_at = now(),
    ordered_at = case when ${status} = 'ordered' then now() else ordered_at end,
    closed_at = case when ${status} in ('received', 'cancelled') then now() else closed_at end
    where id = ${id}`);
}

/** Goods arriving. With a PO it tops up that PO's lines (never past what was ordered); without one it is opening stock. */
export async function receiveGoods(
  tx: Tx,
  a: Actor,
  p: {
    poId?: string;
    locationId: string;
    supplierId?: string;
    receivedOn: string;
    note?: string;
    lines: {
      poLineId?: string;
      itemId?: string;
      qty: number;
      unitCostMinor?: number;
      serials?: string[];
    }[];
    idempotencyKey?: string;
  },
): Promise<{
  id: string;
  grnNo: string;
  replayed: boolean;
  assets: { id: string; tagNo: string }[];
}> {
  const place = await placeOf(tx, p.locationId);
  if (place.archived) throw new AppError('INVENTORY_ARCHIVED');
  const no = await nextCounter(tx, a.institutionId, 'grn');
  if (p.idempotencyKey) {
    const [dup] = (
      await tx.execute<{ id: string; grn_no: string }>(
        sql`select id, grn_no from goods_receipts where idempotency_key = ${p.idempotencyKey}`,
      )
    ).rows;
    if (dup) {
      await releaseCounter(tx, a.institutionId, 'grn');
      const again = await tx.execute<{ id: string; tag: string }>(sql`
        select x.id, x.tag_no as tag from assets x join goods_receipt_lines l on l.id = x.grn_line_id
        where l.grn_id = ${dup.id} order by x.tag_no`);
      return {
        id: dup.id,
        grnNo: dup.grn_no,
        replayed: true,
        assets: again.rows.map((r) => ({ id: r.id, tagNo: r.tag })),
      };
    }
  }
  let po: PoRow | null = null;
  if (p.poId) {
    po = await lockPo(tx, p.poId);
    if (!['approved', 'ordered', 'partially_received'].includes(po.status))
      throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
    if (po.campusId !== place.campusId)
      throw invalid('locationId', 'Choose a place in the same campus as the order');
  }
  const [g] = (
    await tx.execute<{ id: string }>(sql`
      insert into goods_receipts (institution_id, campus_id, grn_no, po_id, supplier_id, location_id,
        received_on, note, idempotency_key, received_by)
      values (${a.institutionId}, ${place.campusId}, ${grnNumber(no)}, ${p.poId ?? null},
        ${po?.supplierId ?? p.supplierId ?? null}, ${place.id}, ${p.receivedOn}, ${p.note ?? null},
        ${p.idempotencyKey ?? null}, ${a.userId}) returning id`)
  ).rows;
  const grnId = g?.id as string;
  const assets: { id: string; tagNo: string }[] = [];
  const touched = new Set<string>();
  for (const line of p.lines) {
    let itemId = line.itemId;
    let cost = line.unitCostMinor;
    if (po) {
      if (!line.poLineId) throw invalid('lines', 'Every line must say which order line it is for');
      if (touched.has(line.poLineId)) throw invalid('lines', 'An order line appears twice');
      touched.add(line.poLineId);
      const [pl] = (
        await tx.execute<{ item: string; qty: number; got: number; cost: number }>(sql`
          select item_id as item, qty, received_qty as got, unit_cost_minor as cost
          from purchase_order_lines where id = ${line.poLineId} and po_id = ${po.id} for update`)
      ).rows;
      if (!pl) throw new AppError('RESOURCE_NOT_FOUND');
      if (line.qty > pl.qty - pl.got)
        throw new AppError('INVENTORY_RECEIPT_EXCEEDS_ORDER', { outstanding: pl.qty - pl.got });
      itemId = pl.item;
      cost = cost ?? pl.cost;
      await tx.execute(
        sql`update purchase_order_lines set received_qty = received_qty + ${line.qty} where id = ${line.poLineId}`,
      );
    } else {
      if (!itemId) throw invalid('lines', 'Every line needs an item');
      if (cost === undefined) throw invalid('lines', 'Every line needs a unit cost');
    }
    const item = await itemOf(tx, itemId as string);
    if (item.archived) throw new AppError('INVENTORY_ARCHIVED');
    const [gl] = (
      await tx.execute<{ id: string }>(sql`
        insert into goods_receipt_lines (institution_id, campus_id, grn_id, po_line_id, item_id, qty, unit_cost_minor)
        values (${a.institutionId}, ${place.campusId}, ${grnId}, ${line.poLineId ?? null}, ${itemId},
          ${line.qty}, ${cost ?? 0}) returning id`)
    ).rows;
    if (item.kind === 'consumable') {
      await receiveStock(tx, a, {
        itemId: item.id,
        locationId: place.id,
        qty: line.qty,
        unitCostMinor: cost ?? 0,
        refKind: 'grn',
        refId: grnId,
        note: grnNumber(no),
      });
    } else {
      if (line.serials?.length && line.serials.length !== line.qty)
        throw invalid('lines', 'Give one serial number per unit, or none');
      assets.push(
        ...(await createAssets(tx, a, {
          itemId: item.id,
          campusId: place.campusId,
          locationId: place.id,
          purchaseDate: p.receivedOn,
          purchaseCostMinor: cost ?? 0,
          usefulLifeMonths: item.usefulLifeMonths,
          salvageMinor: item.salvageMinor,
          count: line.qty,
          serials: line.serials?.length ? line.serials : undefined,
          grnLineId: gl?.id,
        })),
      );
    }
  }
  if (po) {
    const [open] = (
      await tx.execute<{ n: number }>(sql`select count(*)::int as n from purchase_order_lines
        where po_id = ${po.id} and received_qty < qty`)
    ).rows;
    await setPoStatus(tx, po.id, open?.n ? 'partially_received' : 'received');
    if (!open?.n && po.requisitionId) await fulfilRequisition(tx, a, po.requisitionId, po.poNo);
  }
  return { id: grnId, grnNo: grnNumber(no), replayed: false, assets };
}

/** Everything ordered has arrived, so the request it came from is done. */
async function fulfilRequisition(tx: Tx, a: Actor, requisitionId: string, poNo: string) {
  const [r] = (
    await tx.execute<{ requester: string; title: string; campus: string }>(sql`
      update requisitions set status = 'fulfilled', updated_at = now()
      where id = ${requisitionId} and status = 'approved'
      returning requester_user_id as requester, title, campus_id as campus`)
  ).rows;
  if (!r) return;
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'requisition.fulfilled',
    entityType: 'requisition',
    entityId: requisitionId,
    meta: { from: 'approved', via: poNo },
  });
  await notifyUsers(tx, a.institutionId, [r.requester], {
    kind: 'announcement',
    title: 'Requisition fulfilled',
    body: `${r.title} (everything on ${poNo} has arrived)`,
    link: '/requisitions',
    campusId: r.campus,
  });
}

/** The `purchase_order` approval was granted. */
export async function applyPoApproved(tx: Tx, a: Actor, id: string) {
  const po = await lockPo(tx, id);
  if (po.status !== 'pending_approval') throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
  await setPoStatus(tx, id, 'approved');
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'inventory.po_approved',
    entityType: 'purchase_order',
    entityId: id,
    meta: { poNo: po.poNo },
  });
  await notifyUsers(tx, a.institutionId, [po.createdBy], {
    kind: 'announcement',
    title: 'Purchase order approved',
    body: po.poNo,
    link: `/inventory/purchase-orders/${id}`,
    campusId: po.campusId,
  });
}

export async function applyPoRejected(tx: Tx, a: Actor, id: string, note?: string) {
  const po = await lockPo(tx, id);
  if (po.status !== 'pending_approval') throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
  await setPoStatus(tx, id, 'rejected');
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'inventory.po_rejected',
    entityType: 'purchase_order',
    entityId: id,
    meta: { poNo: po.poNo, ...(note ? { reason: note } : {}) },
  });
  await notifyUsers(tx, a.institutionId, [po.createdBy], {
    kind: 'announcement',
    title: 'Purchase order not approved',
    body: `${po.poNo}${note ? `: ${note}` : ''}`,
    link: `/inventory/purchase-orders/${id}`,
    campusId: po.campusId,
  });
}
