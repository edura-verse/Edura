import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { isApprovalRequired, requestApproval } from '../../../platform/approvals/engine.js';
import { disposeAsset, lockAsset } from './asset-ops.js';
import { averageCost, itemOf, placeOf } from './shared.js';
import { writeOffStock } from './stock-ops.js';

export interface WriteOffRequest {
  targetKind: 'stock' | 'asset';
  itemId?: string;
  locationId?: string;
  qty?: number;
  assetId?: string;
  reason: string;
  idempotencyKey?: string;
}

/**
 * Asks to take stock off the books, or an asset out of the register. Nothing changes until the
 * `stock_write_off` approval is granted (applyWriteOff below runs inside that decision).
 */
export async function requestWriteOff(tx: Tx, a: Actor, p: WriteOffRequest) {
  if (p.idempotencyKey) {
    const [dup] = (
      await tx.execute<{ id: string }>(
        sql`select id from stock_write_offs where idempotency_key = ${p.idempotencyKey}`,
      )
    ).rows;
    if (dup) return { id: dup.id, replayed: true };
  }
  let campusId: string;
  let amount: number;
  let summary: string;
  if (p.targetKind === 'stock') {
    if (!p.itemId || !p.locationId || !p.qty) throw new AppError('VALIDATION_FAILED');
    const item = await itemOf(tx, p.itemId);
    if (item.kind !== 'consumable') throw new AppError('INVENTORY_WRONG_ITEM_KIND');
    const place = await placeOf(tx, p.locationId);
    const [lv] = (
      await tx.execute<{ qty: number; neg: boolean }>(
        sql`select qty, allow_negative as neg from stock_levels where item_id = ${p.itemId} and location_id = ${p.locationId}`,
      )
    ).rows;
    if (!lv || (lv.qty < p.qty && !lv.neg))
      throw new AppError('INVENTORY_INSUFFICIENT_STOCK', {
        available: lv?.qty ?? 0,
        requested: p.qty,
      });
    campusId = place.campusId;
    amount = p.qty * (await averageCost(tx, p.itemId, item.unitCostMinor));
    summary = `Write off ${p.qty} ${item.unit} of ${item.name} at ${place.name}`;
  } else {
    if (!p.assetId) throw new AppError('VALIDATION_FAILED');
    const asset = await lockAsset(tx, p.assetId);
    if (
      asset.status === 'disposed' ||
      asset.status === 'assigned' ||
      asset.status === 'under_maintenance'
    )
      throw new AppError('INVENTORY_ASSET_INVALID_TRANSITION');
    campusId = asset.campusId;
    amount = asset.purchaseCostMinor;
    summary = `Dispose of ${asset.itemName} (${asset.tagNo})`;
  }
  const [r] = (
    await tx.execute<{ id: string }>(sql`
      insert into stock_write_offs (institution_id, campus_id, target_kind, item_id, location_id, qty, asset_id,
        reason, requested_by, idempotency_key)
      values (${a.institutionId}, ${campusId}, ${p.targetKind}, ${p.itemId ?? null}, ${p.locationId ?? null},
        ${p.qty ?? null}, ${p.assetId ?? null}, ${p.reason}, ${a.userId}, ${p.idempotencyKey ?? null}) returning id`)
  ).rows;
  const id = r?.id as string;
  if (await isApprovalRequired(tx, 'stock_write_off'))
    await requestApproval(tx, a, {
      kind: 'stock_write_off',
      subjectId: id,
      summary: `${summary}: ${p.reason}`.slice(0, 300),
      amountMinor: amount,
      campusId,
    });
  // Approval switched off for this institute (Approval Rules): the write-off applies at once.
  else await applyWriteOffApproved(tx, a, id);
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'inventory.write_off_requested',
    entityType: 'stock_write_off',
    entityId: id,
    meta: { targetKind: p.targetKind, summary },
  });
  return { id, replayed: false };
}

async function lockWriteOff(tx: Tx, id: string) {
  const [w] = (
    await tx.execute<{
      status: string;
      kind: 'stock' | 'asset';
      item: string | null;
      loc: string | null;
      qty: number | null;
      asset: string | null;
      reason: string;
      by: string;
      campus: string;
    }>(sql`select campus_id as campus, status, target_kind as kind, item_id as item, location_id as loc, qty, asset_id as asset,
        reason, requested_by as by from stock_write_offs where id = ${id} for update`)
  ).rows;
  if (!w) throw new AppError('RESOURCE_NOT_FOUND');
  if (w.status !== 'pending') throw new AppError('INVENTORY_WRITE_OFF_NOT_PENDING');
  return w;
}

/** The approval was granted: do what was asked, in the same transaction as the decision. */
export async function applyWriteOffApproved(tx: Tx, a: Actor, id: string, note?: string) {
  const w = await lockWriteOff(tx, id);
  if (w.kind === 'stock')
    await writeOffStock(tx, a, {
      itemId: w.item as string,
      locationId: w.loc as string,
      qty: w.qty as number,
      writeOffId: id,
      note: w.reason,
    });
  else await disposeAsset(tx, w.asset as string, w.reason);
  await tx.execute(sql`update stock_write_offs set status = 'approved', decided_by = ${a.userId},
    decided_at = now(), decision_note = ${note ?? null} where id = ${id}`);
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'inventory.write_off_approved',
    entityType: 'stock_write_off',
    entityId: id,
    meta: { targetKind: w.kind },
  });
  await notifyUsers(tx, a.institutionId, [w.by], {
    kind: 'announcement',
    title: 'Write-off approved',
    body: w.reason,
    link: '/inventory',
    campusId: w.campus,
  });
}

export async function applyWriteOffRejected(tx: Tx, a: Actor, id: string, note?: string) {
  const w = await lockWriteOff(tx, id);
  await tx.execute(sql`update stock_write_offs set status = 'rejected', decided_by = ${a.userId},
    decided_at = now(), decision_note = ${note ?? null} where id = ${id}`);
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'inventory.write_off_rejected',
    entityType: 'stock_write_off',
    entityId: id,
    meta: note ? { reason: note } : undefined,
  });
  await notifyUsers(tx, a.institutionId, [w.by], {
    kind: 'announcement',
    title: 'Write-off not approved',
    body: `${w.reason}${note ? `: ${note}` : ''}`,
    link: '/inventory',
    campusId: w.campus,
  });
}

export async function cancelWriteOff(tx: Tx, a: Actor, id: string) {
  await lockWriteOff(tx, id);
  await tx.execute(
    sql`update stock_write_offs set status = 'cancelled', decided_by = ${a.userId}, decided_at = now() where id = ${id}`,
  );
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: 'inventory.write_off_cancelled',
    entityType: 'stock_write_off',
    entityId: id,
  });
}
