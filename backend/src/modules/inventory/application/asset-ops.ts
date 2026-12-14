import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { formatAssetTag } from '../domain/tags.js';
import { getSettings, nextCounter, placeOf } from './shared.js';

export type AssigneeKind = 'staff' | 'room' | 'class';
export type AssetStatus = 'in_store' | 'assigned' | 'under_maintenance' | 'disposed';

interface AssetLock {
  id: string;
  campusId: string;
  status: AssetStatus;
  assigneeKind: AssigneeKind | null;
  assigneeId: string | null;
  locationId: string | null;
  tagNo: string;
  itemName: string;
  purchaseCostMinor: number;
}

/** Locks the asset row for the rest of the transaction (concurrent assign / return / dispose take turns). */
export async function lockAsset(tx: Tx, assetId: string): Promise<AssetLock> {
  const [r] = (
    await tx.execute<{
      id: string;
      campus: string;
      status: AssetStatus;
      kind: AssigneeKind | null;
      to: string | null;
      loc: string | null;
      tag: string;
      name: string;
      cost: number;
    }>(sql`select a.id, a.campus_id as campus, a.status, a.assignee_kind as kind, a.assignee_id as to,
        a.location_id as loc, a.tag_no as tag, i.name, a.purchase_cost_minor as cost
      from assets a join inventory_items i on i.id = a.item_id where a.id = ${assetId} for update of a`)
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  return {
    id: r.id,
    campusId: r.campus,
    status: r.status,
    assigneeKind: r.kind,
    assigneeId: r.to,
    locationId: r.loc,
    tagNo: r.tag,
    itemName: r.name,
    purchaseCostMinor: r.cost,
  };
}

/**
 * Makes `count` tagged assets of an item (a goods receipt of laptops, or the opening register).
 * Tags come from the institute's sequence: PREFIX-000001, -000002, ...
 */
export async function createAssets(
  tx: Tx,
  a: Actor,
  p: {
    itemId: string;
    campusId: string;
    locationId: string | null;
    purchaseDate: string;
    purchaseCostMinor: number;
    usefulLifeMonths: number | null;
    salvageMinor: number;
    count: number;
    serials?: (string | null)[];
    grnLineId?: string | null;
    notes?: string | null;
  },
): Promise<{ id: string; tagNo: string }[]> {
  const settings = await getSettings(tx, a.institutionId);
  const first = await nextCounter(tx, a.institutionId, 'asset_tag', p.count);
  const made: { id: string; tagNo: string }[] = [];
  for (let n = 0; n < p.count; n++) {
    const tag = formatAssetTag(settings.assetTagPrefix, first + n);
    const [r] = (
      await tx.execute<{ id: string }>(sql`
        insert into assets (institution_id, campus_id, tag_no, item_id, serial_no, purchase_date,
          purchase_cost_minor, useful_life_months, salvage_minor, location_id, grn_line_id, notes, created_by)
        values (${a.institutionId}, ${p.campusId}, ${tag}, ${p.itemId}, ${p.serials?.[n] ?? null},
          ${p.purchaseDate}, ${p.purchaseCostMinor}, ${p.usefulLifeMonths}, ${p.salvageMinor},
          ${p.locationId}, ${p.grnLineId ?? null}, ${p.notes ?? null}, ${a.userId}) returning id`)
    ).rows;
    made.push({ id: r?.id as string, tagNo: tag });
  }
  return made;
}

/** Who may hold an asset: a staff member, a room or a class of the asset's campus. */
async function assertHolder(tx: Tx, a: Actor, kind: AssigneeKind, id: string, campusId: string) {
  const ok =
    kind === 'staff'
      ? (
          await tx.execute(sql`select 1 from memberships m where m.institution_id = ${a.institutionId}
            and m.user_id = ${id} and m.status = 'active'
            and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
              where mr.membership_id = m.id and r.key not in ('student', 'guardian'))`)
        ).rowCount
      : kind === 'room'
        ? (await tx.execute(sql`select 1 from rooms where id = ${id} and campus_id = ${campusId}`))
            .rowCount
        : (
            await tx.execute(
              sql`select 1 from classes where id = ${id} and campus_id = ${campusId}`,
            )
          ).rowCount;
  if (!ok) throw new AppError('RESOURCE_NOT_FOUND');
}

export async function assignAsset(
  tx: Tx,
  a: Actor,
  assetId: string,
  p: { toKind: AssigneeKind; toId: string; note?: string },
) {
  const asset = await lockAsset(tx, assetId);
  if (asset.status !== 'in_store') throw new AppError('INVENTORY_ASSET_INVALID_TRANSITION');
  await assertHolder(tx, a, p.toKind, p.toId, asset.campusId);
  await tx.execute(sql`insert into asset_assignments (institution_id, campus_id, asset_id, to_kind, to_id, assigned_by, note)
    values (${a.institutionId}, ${asset.campusId}, ${assetId}, ${p.toKind}, ${p.toId}, ${a.userId}, ${p.note ?? null})`);
  await tx.execute(sql`update assets set status = 'assigned', assignee_kind = ${p.toKind},
    assignee_id = ${p.toId}, updated_at = now() where id = ${assetId}`);
  return asset;
}

export async function returnAsset(
  tx: Tx,
  a: Actor,
  assetId: string,
  p: { condition: 'good' | 'fair' | 'damaged'; note?: string; locationId?: string },
) {
  const asset = await lockAsset(tx, assetId);
  if (!asset.assigneeId) throw new AppError('INVENTORY_ASSET_NOT_ASSIGNED');
  let locationId = p.locationId ?? asset.locationId;
  if (p.locationId) {
    const place = await placeOf(tx, p.locationId);
    if (place.campusId !== asset.campusId || place.archived)
      throw new AppError('RESOURCE_NOT_FOUND');
    locationId = place.id;
  }
  await tx.execute(sql`update asset_assignments set returned_at = now(), returned_by = ${a.userId},
    return_condition = ${p.condition}, return_note = ${p.note ?? null}
    where asset_id = ${assetId} and returned_at is null`);
  await tx.execute(sql`update assets set status = case when status = 'under_maintenance' then status else 'in_store' end,
    assignee_kind = null, assignee_id = null, location_id = ${locationId}, updated_at = now() where id = ${assetId}`);
  return asset;
}

export async function startMaintenance(
  tx: Tx,
  a: Actor,
  assetId: string,
  p: { kind: 'repair' | 'service' | 'inspection'; description: string; supplierId?: string },
) {
  const asset = await lockAsset(tx, assetId);
  if (asset.status !== 'in_store' && asset.status !== 'assigned')
    throw new AppError('INVENTORY_ASSET_INVALID_TRANSITION');
  await tx.execute(sql`insert into asset_maintenance (institution_id, campus_id, asset_id, kind, description,
      supplier_id, status_before, opened_by)
    values (${a.institutionId}, ${asset.campusId}, ${assetId}, ${p.kind}, ${p.description},
      ${p.supplierId ?? null}, ${asset.status}, ${a.userId})`);
  await tx.execute(
    sql`update assets set status = 'under_maintenance', updated_at = now() where id = ${assetId}`,
  );
  return asset;
}

export async function finishMaintenance(
  tx: Tx,
  a: Actor,
  assetId: string,
  p: { outcome?: string; costMinor?: number },
) {
  const asset = await lockAsset(tx, assetId);
  if (asset.status !== 'under_maintenance')
    throw new AppError('INVENTORY_ASSET_INVALID_TRANSITION');
  await tx.execute(sql`update asset_maintenance set closed_at = now(), closed_by = ${a.userId},
    outcome = ${p.outcome ?? null}, cost_minor = ${p.costMinor ?? null}
    where asset_id = ${assetId} and closed_at is null`);
  // Back to whoever has it, else back in store.
  await tx.execute(sql`update assets set status = case when assignee_id is null then 'in_store' else 'assigned' end,
    updated_at = now() where id = ${assetId}`);
  return asset;
}

/** An approved disposal: the asset leaves the register (kept for history and reports, never deleted). */
export async function disposeAsset(tx: Tx, assetId: string, reason: string) {
  const asset = await lockAsset(tx, assetId);
  if (
    asset.status === 'disposed' ||
    asset.status === 'assigned' ||
    asset.status === 'under_maintenance'
  )
    throw new AppError('INVENTORY_ASSET_INVALID_TRANSITION');
  await tx.execute(sql`update assets set status = 'disposed', disposed_at = now(), disposal_reason = ${reason},
    updated_at = now() where id = ${assetId}`);
  return asset;
}
