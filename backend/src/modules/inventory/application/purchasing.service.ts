import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { isApprovalRequired, requestApproval } from '../../../platform/approvals/engine.js';
import { cancelOpenRequest } from './approvals.js';
import {
  createPo,
  lockPo,
  type PoLineInput,
  type PoStatus,
  poTotal,
  receiveGoods,
  replacePo,
  setPoStatus,
} from './purchasing-ops.js';
import { campusFor, getSettings } from './shared.js';

const ORDERABLE: PoStatus[] = ['approved'];
const CANCELLABLE: PoStatus[] = ['draft', 'pending_approval', 'approved', 'ordered', 'rejected'];

@Injectable()
export class PurchasingService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(
    a: Actor,
    f: { status?: string; supplierId?: string; q?: string; limit: number; offset: number },
  ) {
    return this.tenant(a, async (tx) => {
      const where = sql`where true ${f.status ? sql`and p.status = ${f.status}` : sql``}
        ${f.supplierId ? sql`and p.supplier_id = ${f.supplierId}` : sql``}
        ${f.q ? sql`and (p.po_no ilike ${`%${f.q}%`} or s.name ilike ${`%${f.q}%`})` : sql``}`;
      const [t] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from purchase_orders p join suppliers s on s.id = p.supplier_id ${where}`,
        )
      ).rows;
      const rows = (
        await tx.execute<{
          id: string;
          po_no: string;
          status: PoStatus;
          supplier: string;
          supplier_id: string;
          campus_id: string;
          requisition_id: string | null;
          lines: number;
          total: string;
          created_at: string;
          expected_on: string | null;
        }>(sql`select p.id, p.po_no, p.status, s.name as supplier, p.supplier_id, p.campus_id, p.requisition_id,
            (select count(*)::int from purchase_order_lines l where l.po_id = p.id) as lines,
            (select coalesce(sum(l.qty::bigint * l.unit_cost_minor), 0)::text from purchase_order_lines l where l.po_id = p.id) as total,
            p.created_at::text, p.expected_on::text
          from purchase_orders p join suppliers s on s.id = p.supplier_id ${where}
          order by p.created_at desc limit ${f.limit} offset ${f.offset}`)
      ).rows;
      return {
        total: t?.n ?? 0,
        rows: rows.map((r) => ({
          id: r.id,
          poNo: r.po_no,
          status: r.status,
          supplier: r.supplier,
          supplierId: r.supplier_id,
          campusId: r.campus_id,
          requisitionId: r.requisition_id,
          lineCount: r.lines,
          totalMinor: Number(r.total),
          createdAt: r.created_at,
          expectedOn: r.expected_on,
        })),
      };
    });
  }

  get(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [p] = (
        await tx.execute<{
          id: string;
          po_no: string;
          status: PoStatus;
          supplier: string;
          supplier_id: string;
          campus_id: string;
          requisition_id: string | null;
          req_title: string | null;
          loc: string | null;
          loc_name: string | null;
          expected_on: string | null;
          notes: string | null;
          by: string;
          created_at: string;
          ordered_at: string | null;
        }>(sql`select p.id, p.po_no, p.status, s.name as supplier, p.supplier_id, p.campus_id, p.requisition_id,
            r.title as req_title, p.deliver_to_location_id as loc, l.name as loc_name, p.expected_on::text, p.notes,
            u.display_name as by, p.created_at::text, p.ordered_at::text
          from purchase_orders p join suppliers s on s.id = p.supplier_id
          join users u on u.id = p.created_by
          left join requisitions r on r.id = p.requisition_id
          left join stock_locations l on l.id = p.deliver_to_location_id where p.id = ${id}`)
      ).rows;
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      const lines = (
        await tx.execute<{
          id: string;
          item_id: string;
          item: string;
          unit: string;
          kind: string;
          qty: number;
          cost: number;
          got: number;
        }>(sql`select l.id, l.item_id, i.name as item, i.unit, i.kind, l.qty, l.unit_cost_minor as cost, l.received_qty as got
          from purchase_order_lines l join inventory_items i on i.id = l.item_id where l.po_id = ${id} order by lower(i.name)`)
      ).rows;
      const receipts = (
        await tx.execute<{ id: string; grn_no: string; received_on: string; location: string }>(sql`
          select g.id, g.grn_no, g.received_on::text, l.name as location from goods_receipts g
          join stock_locations l on l.id = g.location_id where g.po_id = ${id} order by g.created_at`)
      ).rows;
      return {
        id: p.id,
        poNo: p.po_no,
        status: p.status,
        supplier: p.supplier,
        supplierId: p.supplier_id,
        campusId: p.campus_id,
        requisitionId: p.requisition_id,
        requisitionTitle: p.req_title,
        deliverToLocationId: p.loc,
        deliverTo: p.loc_name,
        expectedOn: p.expected_on,
        notes: p.notes,
        createdBy: p.by,
        createdAt: p.created_at,
        orderedAt: p.ordered_at,
        totalMinor: lines.reduce((s, l) => s + l.qty * l.cost, 0),
        lines: lines.map((l) => ({
          id: l.id,
          itemId: l.item_id,
          item: l.item,
          unit: l.unit,
          kind: l.kind,
          qty: l.qty,
          unitCostMinor: l.cost,
          receivedQty: l.got,
        })),
        receipts: receipts.map((r) => ({
          id: r.id,
          grnNo: r.grn_no,
          receivedOn: r.received_on,
          location: r.location,
        })),
      };
    });
  }

  create(
    a: Actor,
    p: {
      supplierId: string;
      campusId?: string;
      deliverToLocationId?: string | null;
      expectedOn?: string | null;
      notes?: string | null;
      lines: PoLineInput[];
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const campusId = p.deliverToLocationId
        ? (
            await tx.execute<{ c: string }>(
              sql`select campus_id as c from stock_locations where id = ${p.deliverToLocationId}`,
            )
          ).rows[0]?.c
        : campusFor(a, p.campusId);
      if (!campusId) throw new AppError('RESOURCE_NOT_FOUND');
      const r = await createPo(tx, a, { ...p, campusId });
      if (!r.replayed)
        await this.audit(tx, a, 'inventory.po_created', 'purchase_order', r.id, { poNo: r.poNo });
      return { id: r.id, poNo: r.poNo };
    });
  }

  /** "Create PO": a draft purchase order from an approved requisition's lines. */
  fromRequisition(
    a: Actor,
    requisitionId: string,
    p: {
      supplierId: string;
      deliverToLocationId?: string | null;
      expectedOn?: string | null;
      /** For lines typed as free text: which catalog item they are, and the price. */
      lines?: { lineId: string; itemId?: string; unitCostMinor?: number }[];
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [req] = (
        await tx.execute<{ status: string; campus: string; title: string }>(
          sql`select status, campus_id as campus, title from requisitions where id = ${requisitionId} for update`,
        )
      ).rows;
      if (!req) throw new AppError('RESOURCE_NOT_FOUND');
      if (req.status !== 'approved') throw new AppError('REQUISITION_INVALID_TRANSITION');
      const lines = (
        await tx.execute<{
          id: string;
          item_id: string | null;
          description: string;
          qty: number;
          cost: number | null;
        }>(sql`select id, item_id, description, qty, est_unit_cost_minor as cost from requisition_lines
          where requisition_id = ${requisitionId} order by position`)
      ).rows;
      if (!lines.length) throw invalid('requisitionId', 'This requisition has no item lines');
      const over = new Map((p.lines ?? []).map((l) => [l.lineId, l]));
      const po: PoLineInput[] = [];
      for (const l of lines) {
        const itemId = over.get(l.id)?.itemId ?? l.item_id;
        if (!itemId) throw new AppError('INVENTORY_LINE_NEEDS_ITEM', { line: l.description });
        po.push({
          itemId,
          qty: l.qty,
          unitCostMinor: over.get(l.id)?.unitCostMinor ?? l.cost ?? 0,
        });
      }
      // Two lines that are the same item become one order line.
      const merged = [
        ...po
          .reduce(
            (m, l) => m.set(l.itemId, { ...l, qty: (m.get(l.itemId)?.qty ?? 0) + l.qty }),
            new Map<string, PoLineInput>(),
          )
          .values(),
      ];
      const r = await createPo(tx, a, {
        supplierId: p.supplierId,
        campusId: req.campus,
        requisitionId,
        deliverToLocationId: p.deliverToLocationId,
        expectedOn: p.expectedOn,
        notes: `From requisition: ${req.title}`,
        lines: merged,
        idempotencyKey: p.idempotencyKey,
      });
      if (!r.replayed)
        await this.audit(tx, a, 'inventory.po_created', 'purchase_order', r.id, {
          poNo: r.poNo,
          requisitionId,
        });
      return { id: r.id, poNo: r.poNo };
    });
  }

  update(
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
    return this.tenant(a, async (tx) => {
      await replacePo(tx, a, id, p);
      await this.audit(tx, a, 'inventory.po_changed', 'purchase_order', id);
    });
  }

  /** Draft -> approved at once, or -> waiting for approval when the order is at or above the institute's limit. */
  submit(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const po = await lockPo(tx, id);
      if (po.status !== 'draft') throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
      const total = await poTotal(tx, id);
      const [n] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from purchase_order_lines where po_id = ${id}`,
        )
      ).rows;
      if (!n?.n) throw invalid('lines', 'Add at least one line');
      const settings = await getSettings(tx, a.institutionId);
      // The module's own amount (Inventory Settings) decides when an order needs approval at all; the
      // engine decides who approves (Approval Rules) and can be switched off for the kind.
      const needs =
        settings.poApprovalThresholdMinor !== null &&
        total >= settings.poApprovalThresholdMinor &&
        (await isApprovalRequired(tx, 'purchase_order'));
      await setPoStatus(tx, id, needs ? 'pending_approval' : 'approved');
      if (needs)
        await requestApproval(tx, a, {
          kind: 'purchase_order',
          subjectId: id,
          summary: `Purchase order ${po.poNo}`,
          amountMinor: total,
          campusId: po.campusId,
        });
      await this.audit(
        tx,
        a,
        needs ? 'inventory.po_submitted' : 'inventory.po_approved',
        'purchase_order',
        id,
        {
          poNo: po.poNo,
          totalMinor: total,
        },
      );
      return { status: needs ? ('pending_approval' as const) : ('approved' as const) };
    });
  }

  order(a: Actor, id: string) {
    return this.step(a, id, ORDERABLE, 'ordered', 'inventory.po_ordered');
  }
  reopen(a: Actor, id: string) {
    return this.step(a, id, ['rejected'], 'draft', 'inventory.po_reopened');
  }
  /** The supplier will send no more: a partly received order is closed as it stands. */
  close(a: Actor, id: string) {
    return this.step(a, id, ['partially_received'], 'received', 'inventory.po_closed');
  }
  cancel(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const po = await lockPo(tx, id);
      if (!CANCELLABLE.includes(po.status)) throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
      const [got] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from purchase_order_lines where po_id = ${id} and received_qty > 0`,
        )
      ).rows;
      if (got?.n) throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
      if (po.status === 'pending_approval')
        // The controller already required inventory:manage, which lets a store manager withdraw any
        // order of the institute, so the engine is given the authority to cancel someone else's request.
        await cancelOpenRequest(
          tx,
          { ...a, permissions: new Set(['approvals:manage']) },
          'purchase_order',
          id,
        );
      else await setPoStatus(tx, id, 'cancelled');
      await this.audit(tx, a, 'inventory.po_cancelled', 'purchase_order', id, { poNo: po.poNo });
    });
  }

  private step(a: Actor, id: string, from: PoStatus[], to: PoStatus, action: string) {
    return this.tenant(a, async (tx) => {
      const po = await lockPo(tx, id);
      if (!from.includes(po.status)) throw new AppError('INVENTORY_PO_INVALID_TRANSITION');
      await setPoStatus(tx, id, to);
      await this.audit(tx, a, action, 'purchase_order', id, { poNo: po.poNo });
    });
  }

  receive(a: Actor, p: Parameters<typeof receiveGoods>[2]) {
    return this.tenant(a, async (tx) => {
      const r = await receiveGoods(tx, a, p);
      if (!r.replayed)
        await this.audit(tx, a, 'inventory.goods_received', 'goods_receipt', r.id, {
          grnNo: r.grnNo,
          poId: p.poId ?? null,
          lines: p.lines.length,
        });
      return r;
    });
  }

  receipts(a: Actor, f: { limit: number; offset: number }) {
    return this.tenant(a, async (tx) => {
      const [t] = (
        await tx.execute<{ n: number }>(sql`select count(*)::int as n from goods_receipts`)
      ).rows;
      const rows = (
        await tx.execute<{
          id: string;
          grn_no: string;
          received_on: string;
          location: string;
          po_no: string | null;
          lines: number;
          by: string;
        }>(sql`select g.id, g.grn_no, g.received_on::text, l.name as location, p.po_no, u.display_name as by,
            (select count(*)::int from goods_receipt_lines x where x.grn_id = g.id) as lines
          from goods_receipts g join stock_locations l on l.id = g.location_id
          join users u on u.id = g.received_by left join purchase_orders p on p.id = g.po_id
          order by g.created_at desc limit ${f.limit} offset ${f.offset}`)
      ).rows;
      return {
        total: t?.n ?? 0,
        rows: rows.map((r) => ({
          id: r.id,
          grnNo: r.grn_no,
          receivedOn: r.received_on,
          location: r.location,
          poNo: r.po_no,
          lineCount: r.lines,
          receivedBy: r.by,
        })),
      };
    });
  }
}
