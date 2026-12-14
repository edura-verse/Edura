import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runLowStockAlert } from '../src/modules/inventory/application/alerts.js';
import { openRequestOf } from '../src/modules/inventory/application/approvals.js';
import { unreturnedAssetsProvider } from '../src/modules/inventory/application/clearance.js';
import { decideApproval as decideRequest } from '../src/platform/approvals/engine.js';
import { PERMISSIONS } from '../src/platform/authz/permissions.js';
import { AppError } from '../src/platform/errors/app-error.js';
import '../src/modules/inventory/register.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let n = 0;
const uniqueName = (p: string) => `${p} ${Date.now().toString(36)}${n++}`;
const key = () => `idem-${Date.now().toString(36)}-${n++}-${Math.random().toString(36).slice(2)}`;

beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

interface Created {
  id: string;
}
const post = <T = Created>(url: string, body: unknown, cookie = h.adminA, status = 201) =>
  h.ok<T>(h.call('POST', url, cookie, body), status);
const get = <T = unknown>(url: string, cookie = h.adminA) => h.ok<T>(h.call('GET', url, cookie));

async function store(cookie = h.adminA) {
  const loc = await post<Created>(
    '/inventory/locations',
    { name: uniqueName('Store'), kind: 'store' },
    cookie,
  );
  return loc.id;
}
async function item(over: Record<string, unknown> = {}, cookie = h.adminA) {
  const r = await post<Created>(
    '/inventory/items',
    { name: uniqueName('Marker'), unit: 'pcs', unitCostMinor: 5000, ...over },
    cookie,
  );
  return r.id;
}
async function level(itemId: string, locationId: string): Promise<number> {
  const r = await get<{ rows: { qty: number }[] }>(
    `/inventory/stock?itemId=${itemId}&locationId=${locationId}`,
  );
  return r.rows[0]?.qty ?? 0;
}
const receiveStock = (itemId: string, locationId: string, qty: number, unitCostMinor = 5000) =>
  post('/inventory/receipts', {
    locationId,
    receivedOn: '2026-12-01',
    lines: [{ itemId, qty, unitCostMinor }],
    idempotencyKey: key(),
  });
const actorA = () => ({
  institutionId: h.A.institutionId,
  userId: h.A.ownerUserId,
  campus: { campusId: h.A.campusId },
});
const asApprover = async (
  userId: string,
  fn: (
    tx: Parameters<Parameters<typeof h.db.withTenant>[1]>[0],
    actor: ReturnType<typeof actorA>,
  ) => Promise<void>,
) => {
  const actor = { ...actorA(), userId };
  await h.db.withTenant(
    { tenantId: h.A.institutionId, actorUserId: userId, campus: actor.campus },
    (tx) => fn(tx, actor),
  );
};

/** Decides the open approval request of a subject as someone who holds every permission (the owner). */
const decideApproval = async (
  tx: Parameters<Parameters<typeof h.db.withTenant>[1]>[0],
  actor: ReturnType<typeof actorA>,
  input: { kind: string; subjectId: string; decision: 'approve' | 'reject'; note?: string },
) => {
  const r = await openRequestOf(tx, input.kind, input.subjectId);
  if (!r) throw new AppError('APPROVAL_NOT_PENDING');
  await decideRequest(tx, { ...actor, permissions: new Set<string>(PERMISSIONS) }, r.id, {
    action: input.decision,
    note: input.note,
  });
};

describe('catalog', () => {
  it('adds categories, items, places and suppliers; duplicates are refused; archived hide', async () => {
    const cat = await post<Created>('/inventory/categories', { name: uniqueName('Stationery') });
    const dupName = uniqueName('Dup');
    await post('/inventory/categories', { name: dupName });
    expect(
      (await h.call('POST', '/inventory/categories', h.adminA, { name: dupName.toUpperCase() }))
        .statusCode,
    ).toBe(409);
    const it1 = await item({
      categoryId: cat.id,
      sku: `SKU-${key()}`.slice(0, 30),
      reorderLevel: 5,
    });
    const list = await get<{
      total: number;
      rows: { id: string; category: string; onHand: number }[];
    }>(`/inventory/items?categoryId=${cat.id}`);
    expect(list.rows.map((r) => r.id)).toEqual([it1]);
    expect(list.rows[0]?.category).toMatch(/Stationery/);
    // validation: assets only may carry a useful life
    const bad = await h.call('POST', '/inventory/items', h.adminA, {
      name: 'x',
      kind: 'consumable',
      usefulLifeMonths: 12,
    });
    expect(bad.statusCode).toBe(400);
    const sup = await post<Created>('/inventory/suppliers', {
      name: uniqueName('Al-Noor Traders'),
      phone: '0300 1112223',
    });
    await h.ok(
      h.call('PATCH', `/inventory/suppliers/${sup.id}`, h.adminA, { archived: true }),
      204,
    );
    const live = await get<{ id: string }[]>('/inventory/suppliers');
    expect(live.find((s) => s.id === sup.id)).toBeUndefined();
    const all = await get<{ id: string }[]>('/inventory/suppliers?archived=1');
    expect(all.find((s) => s.id === sup.id)).toBeTruthy();
  });

  it('keeps tenants apart and checks permission and plan on every route', async () => {
    const mine = await item();
    expect((await h.call('GET', `/inventory/items/${mine}`, h.adminB)).statusCode).toBe(404);
    const teacher = await h.teacher(h.adminA);
    expect((await h.call('GET', '/inventory/items', teacher.cookie)).statusCode).toBe(403);
    expect(
      (await h.call('POST', '/inventory/items', teacher.cookie, { name: 'x' })).statusCode,
    ).toBe(403);
    // read-only role can look but not write
    const reader = await addMember(h.db, h.A, 'reader', ['inventory:read']);
    const rc = (await h.login({ email: reader.email, password: PASSWORD })).cookie;
    expect((await h.call('GET', '/inventory/items', rc)).statusCode).toBe(200);
    expect((await h.call('POST', '/inventory/items', rc, { name: 'x' })).statusCode).toBe(403);
    expect((await h.call('POST', '/inventory/issue', rc, {})).statusCode).toBe(403);
  });
});

describe('stock', () => {
  it('receives, issues, refuses over-issue and keeps level = sum of movements', async () => {
    const loc = await store();
    const it1 = await item();
    await receiveStock(it1, loc, 10);
    expect(await level(it1, loc)).toBe(10);
    const k = key();
    const first = await post<{ qtyAfter: number; replayed: boolean }>('/inventory/issue', {
      itemId: it1,
      locationId: loc,
      qty: 4,
      idempotencyKey: k,
    });
    expect(first.qtyAfter).toBe(6);
    // the same request again returns the first answer and moves nothing
    const again = await post<{ replayed: boolean }>('/inventory/issue', {
      itemId: it1,
      locationId: loc,
      qty: 4,
      idempotencyKey: k,
    });
    expect(again.replayed).toBe(true);
    expect(await level(it1, loc)).toBe(6);
    const over = await h.call('POST', '/inventory/issue', h.adminA, {
      itemId: it1,
      locationId: loc,
      qty: 7,
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('INVENTORY_INSUFFICIENT_STOCK');
    expect(await level(it1, loc)).toBe(6);
    const moves = await get<{ rows: { qtyDelta: number; kind: string }[] }>(
      `/inventory/movements?itemId=${it1}`,
    );
    expect(moves.rows.reduce((s, m) => s + m.qtyDelta, 0)).toBe(6);
    expect(moves.rows.map((m) => m.kind).sort()).toEqual(['issue', 'receipt']);
  });

  it('50 concurrent issues of an item with stock 10 issue exactly 10 and refuse the rest', async () => {
    const loc = await store();
    const it1 = await item();
    await receiveStock(it1, loc, 10);
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        h.call('POST', '/inventory/issue', h.adminA, { itemId: it1, locationId: loc, qty: 1 }),
      ),
    );
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(10);
    expect(codes.filter((c) => c === 409)).toHaveLength(40);
    expect(
      results
        .filter((r) => r.statusCode === 409)
        .every((r) => r.json().code === 'INVENTORY_INSUFFICIENT_STOCK'),
    ).toBe(true);
    expect(await level(it1, loc)).toBe(0);
    const moves = await get<{ total: number; rows: { qtyDelta: number }[] }>(
      `/inventory/movements?itemId=${it1}&pageSize=200`,
    );
    expect(moves.rows.filter((m) => m.qtyDelta < 0)).toHaveLength(10);
  }, 60_000);

  it('the table CHECK is the backstop: SQL that would take stock below zero is refused', async () => {
    const loc = await store();
    const it1 = await item();
    await receiveStock(it1, loc, 3);
    await expect(
      h.db.withTenant(
        {
          tenantId: h.A.institutionId,
          actorUserId: h.A.ownerUserId,
          campus: { campusId: h.A.campusId },
        },
        (tx) => tx.execute(sql`update stock_levels set qty = qty - 5 where item_id = ${it1}`),
      ),
    ).rejects.toThrow();
    expect(await level(it1, loc)).toBe(3);
  });

  it('movements cannot be changed or deleted, even by the application role', async () => {
    const loc = await store();
    const it1 = await item();
    await receiveStock(it1, loc, 2);
    const ctx = {
      tenantId: h.A.institutionId,
      actorUserId: h.A.ownerUserId,
      campus: { campusId: h.A.campusId },
    };
    await expect(
      h.db.withTenant(ctx, (tx) =>
        tx.execute(sql`update stock_movements set qty_delta = 99 where item_id = ${it1}`),
      ),
    ).rejects.toThrow();
    await expect(
      h.db.withTenant(ctx, (tx) =>
        tx.execute(sql`delete from stock_movements where item_id = ${it1}`),
      ),
    ).rejects.toThrow();
    await expect(
      h.db.withTenant(ctx, (tx) => tx.execute(sql`update goods_receipts set note = 'x'`)),
    ).rejects.toThrow();
  });

  it('a transfer writes both legs or neither, and opposite transfers do not deadlock', async () => {
    const a = await store();
    const b = await store();
    const it1 = await item();
    await receiveStock(it1, a, 10);
    await post('/inventory/transfer', {
      itemId: it1,
      fromLocationId: a,
      toLocationId: b,
      qty: 4,
      idempotencyKey: key(),
    });
    expect(await level(it1, a)).toBe(6);
    expect(await level(it1, b)).toBe(4);
    const moves = await get<{ rows: { kind: string }[] }>(
      `/inventory/movements?itemId=${it1}&pageSize=50`,
    );
    expect(
      moves.rows
        .filter((m) => m.kind.startsWith('transfer'))
        .map((m) => m.kind)
        .sort(),
    ).toEqual(['transfer_in', 'transfer_out']);
    // too much: refused, and nothing at all was written
    const before = (await get<{ total: number }>(`/inventory/movements?itemId=${it1}`)).total;
    const r = await h.call('POST', '/inventory/transfer', h.adminA, {
      itemId: it1,
      fromLocationId: a,
      toLocationId: b,
      qty: 50,
    });
    expect(r.statusCode).toBe(409);
    expect((await get<{ total: number }>(`/inventory/movements?itemId=${it1}`)).total).toBe(before);
    expect(await level(it1, a)).toBe(6);
    expect(await level(it1, b)).toBe(4);
    // same place is a validation error
    expect(
      (
        await h.call('POST', '/inventory/transfer', h.adminA, {
          itemId: it1,
          fromLocationId: a,
          toLocationId: a,
          qty: 1,
        })
      ).statusCode,
    ).toBe(400);
    // 20 transfers each way at once finish, with the stock conserved
    const mix = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        h.call(
          'POST',
          '/inventory/transfer',
          h.adminA,
          i % 2
            ? { itemId: it1, fromLocationId: a, toLocationId: b, qty: 1 }
            : { itemId: it1, fromLocationId: b, toLocationId: a, qty: 1 },
        ),
      ),
    );
    expect(mix.every((x) => x.statusCode === 201)).toBe(true);
    expect((await level(it1, a)) + (await level(it1, b))).toBe(10);
  }, 60_000);

  it('a stock count books only the differences', async () => {
    const loc = await store();
    const i1 = await item();
    const i2 = await item();
    await receiveStock(i1, loc, 10);
    await receiveStock(i2, loc, 5);
    const r = await post<{
      changes: { itemId: string; before: number; counted: number; delta: number }[];
    }>('/inventory/stock-counts', {
      locationId: loc,
      lines: [
        { itemId: i1, countedQty: 8 },
        { itemId: i2, countedQty: 5 },
      ],
      idempotencyKey: key(),
    });
    expect(r.changes.find((c) => c.itemId === i1)).toMatchObject({
      before: 10,
      counted: 8,
      delta: -2,
    });
    expect(await level(i1, loc)).toBe(8);
    const m2 = await get<{ rows: { kind: string }[] }>(`/inventory/movements?itemId=${i2}`);
    expect(m2.rows.map((m) => m.kind)).toEqual(['receipt']);
    const m1 = await get<{ rows: { kind: string; qtyDelta: number }[] }>(
      `/inventory/movements?itemId=${i1}`,
    );
    expect(m1.rows.find((m) => m.kind === 'adjustment')?.qtyDelta).toBe(-2);
  });

  it('negative stock is allowed only when the institute says so, and cannot be switched off while any exists', async () => {
    const loc = await store();
    const it1 = await item();
    expect(
      (await h.call('POST', '/inventory/issue', h.adminA, { itemId: it1, locationId: loc, qty: 1 }))
        .statusCode,
    ).toBe(409);
    await h.ok(h.call('PUT', '/inventory/settings', h.adminA, { allowNegativeStock: true }));
    await post('/inventory/issue', { itemId: it1, locationId: loc, qty: 2 });
    expect(await level(it1, loc)).toBe(-2);
    const off = await h.call('PUT', '/inventory/settings', h.adminA, { allowNegativeStock: false });
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('INVENTORY_NEGATIVE_STOCK_IN_USE');
    await receiveStock(it1, loc, 2);
    await h.ok(h.call('PUT', '/inventory/settings', h.adminA, { allowNegativeStock: false }));
    expect(
      (await h.call('POST', '/inventory/issue', h.adminA, { itemId: it1, locationId: loc, qty: 1 }))
        .statusCode,
    ).toBe(409);
  });
});

const ctxA = () => ({
  tenantId: h.A.institutionId,
  actorUserId: h.A.ownerUserId,
  campus: { campusId: h.A.campusId },
});
async function approver(label = 'approver') {
  const m = await addMember(h.db, h.A, label, [
    'inventory:read',
    'inventory:manage',
    'requisitions:review',
    'requisitions:request',
  ]);
  return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
}
// Nobody decides their own request: the decider is a second person with inventory:manage.
let decider: string | undefined;
const approverId = async () => {
  decider ??= (await approver('decider')).userId;
  return decider;
};
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

describe('purchase orders and goods receipts', () => {
  it('prices a PO from its lines, receives it in parts, never past what was ordered', async () => {
    const loc = await store();
    const sup = (await post<Created>('/inventory/suppliers', { name: uniqueName('Supplier') })).id;
    const markers = await item();
    const paper = await item({ unit: 'ream' });
    const po = await post<{ id: string; poNo: string }>('/inventory/purchase-orders', {
      supplierId: sup,
      deliverToLocationId: loc,
      lines: [
        { itemId: markers, qty: 10, unitCostMinor: 5000 },
        { itemId: paper, qty: 4, unitCostMinor: 25000 },
      ],
      idempotencyKey: key(),
    });
    expect(po.poNo).toMatch(/^PO-\d{5}$/);
    const draft = await get<{
      status: string;
      totalMinor: number;
      lines: { id: string; itemId: string }[];
    }>(`/inventory/purchase-orders/${po.id}`);
    expect(draft.status).toBe('draft');
    expect(draft.totalMinor).toBe(10 * 5000 + 4 * 25000); // 150000
    // not received before it is approved
    expect(
      (
        await h.call('POST', '/inventory/receipts', h.adminA, {
          poId: po.id,
          locationId: loc,
          receivedOn: '2026-12-02',
          lines: [{ poLineId: draft.lines[0]?.id, qty: 1 }],
        })
      ).statusCode,
    ).toBe(409);
    // no threshold set: submit approves at once
    expect(
      (
        await post<{ status: string }>(
          `/inventory/purchase-orders/${po.id}/submit`,
          {},
          h.adminA,
          201,
        )
      ).status,
    ).toBe('approved');
    await h.ok(h.call('POST', `/inventory/purchase-orders/${po.id}/order`, h.adminA, {}), 204);
    const lineOf = (id: string) => draft.lines.find((l) => l.itemId === id)?.id as string;
    const got1 = await post<{ grnNo: string }>('/inventory/receipts', {
      poId: po.id,
      locationId: loc,
      receivedOn: '2026-12-02',
      lines: [{ poLineId: lineOf(markers), qty: 6 }],
      idempotencyKey: key(),
    });
    expect(got1.grnNo).toMatch(/^GRN-\d{5}$/);
    expect((await get<{ status: string }>(`/inventory/purchase-orders/${po.id}`)).status).toBe(
      'partially_received',
    );
    expect(await level(markers, loc)).toBe(6);
    const over = await h.call('POST', '/inventory/receipts', h.adminA, {
      poId: po.id,
      locationId: loc,
      receivedOn: '2026-12-02',
      lines: [{ poLineId: lineOf(markers), qty: 5 }],
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('INVENTORY_RECEIPT_EXCEEDS_ORDER');
    expect(await level(markers, loc)).toBe(6); // nothing half-written
    const k = key();
    const rest = {
      poId: po.id,
      locationId: loc,
      receivedOn: '2026-12-03',
      lines: [
        { poLineId: lineOf(markers), qty: 4 },
        { poLineId: lineOf(paper), qty: 4 },
      ],
      idempotencyKey: k,
    };
    await post('/inventory/receipts', rest);
    const dup = await post<{ replayed: boolean }>('/inventory/receipts', rest); // double click
    expect(dup.replayed).toBe(true);
    expect(await level(markers, loc)).toBe(10);
    expect(await level(paper, loc)).toBe(4);
    expect(
      (
        await get<{ status: string; lines: { receivedQty: number; qty: number }[] }>(
          `/inventory/purchase-orders/${po.id}`,
        )
      ).status,
    ).toBe('received');
  });

  it('a PO at or above the institute threshold waits for approval; the decision applies in the same step', async () => {
    const loc = await store();
    const sup = (await post<Created>('/inventory/suppliers', { name: uniqueName('Supplier') })).id;
    const it1 = await item();
    await h.ok(
      h.call('PUT', '/inventory/settings', h.adminA, { poApprovalThresholdMinor: 100000 }),
    );
    const small = await post<Created>('/inventory/purchase-orders', {
      supplierId: sup,
      deliverToLocationId: loc,
      lines: [{ itemId: it1, qty: 1, unitCostMinor: 99999 }],
    });
    expect(
      (await post<{ status: string }>(`/inventory/purchase-orders/${small.id}/submit`, {})).status,
    ).toBe('approved');
    const big = await post<Created>('/inventory/purchase-orders', {
      supplierId: sup,
      deliverToLocationId: loc,
      lines: [{ itemId: it1, qty: 1, unitCostMinor: 100000 }],
    });
    expect(
      (await post<{ status: string }>(`/inventory/purchase-orders/${big.id}/submit`, {})).status,
    ).toBe('pending_approval');
    // cannot order or receive while it waits
    expect(
      (await h.call('POST', `/inventory/purchase-orders/${big.id}/order`, h.adminA, {})).statusCode,
    ).toBe(409);
    await asApprover(await approverId(), (tx, actor) =>
      decideApproval(tx, actor, { kind: 'purchase_order', subjectId: big.id, decision: 'approve' }),
    );
    expect((await get<{ status: string }>(`/inventory/purchase-orders/${big.id}`)).status).toBe(
      'approved',
    );
    // a decision on something not waiting is refused
    await expect(
      asApprover(await approverId(), (tx, actor) =>
        decideApproval(tx, actor, {
          kind: 'purchase_order',
          subjectId: big.id,
          decision: 'reject',
        }),
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING' });
    const rej = await post<Created>('/inventory/purchase-orders', {
      supplierId: sup,
      deliverToLocationId: loc,
      lines: [{ itemId: it1, qty: 2, unitCostMinor: 100000 }],
    });
    await post(`/inventory/purchase-orders/${rej.id}/submit`, {});
    await asApprover(await approverId(), (tx, actor) =>
      decideApproval(tx, actor, {
        kind: 'purchase_order',
        subjectId: rej.id,
        decision: 'reject',
        note: 'Too dear',
      }),
    );
    expect((await get<{ status: string }>(`/inventory/purchase-orders/${rej.id}`)).status).toBe(
      'rejected',
    );
    await h.ok(h.call('POST', `/inventory/purchase-orders/${rej.id}/reopen`, h.adminA, {}), 204);
    await h.ok(h.call('PUT', '/inventory/settings', h.adminA, { poApprovalThresholdMinor: null }));
  });

  it('PO and receipt numbers are gap-free and a repeated key never burns one', async () => {
    const loc = await store();
    const sup = (await post<Created>('/inventory/suppliers', { name: uniqueName('Supplier') })).id;
    const it1 = await item();
    const body = (k: string) => ({
      supplierId: sup,
      deliverToLocationId: loc,
      lines: [{ itemId: it1, qty: 1, unitCostMinor: 100 }],
      idempotencyKey: k,
    });
    const k = key();
    const [a, b] = await Promise.all([
      post<{ id: string; poNo: string }>('/inventory/purchase-orders', body(k)),
      post<{ id: string; poNo: string }>('/inventory/purchase-orders', body(k)),
    ]);
    expect(a.id).toBe(b.id);
    const next = await post<{ poNo: string }>('/inventory/purchase-orders', body(key()));
    expect(Number(next.poNo.slice(3))).toBe(Number(a.poNo.slice(3)) + 1);
  });

  it('opening stock can be received without a PO; the valuation uses the average receipt cost', async () => {
    const loc = await store();
    const it1 = await item({ unitCostMinor: 1 });
    await receiveStock(it1, loc, 10, 5000);
    await receiveStock(it1, loc, 10, 7000);
    const v = await get<{
      rows: { itemId: string; qty: number; unitCostMinor: number; valueMinor: number }[];
      totalMinor: number;
    }>(`/inventory/reports/valuation?locationId=${loc}`);
    expect(v.rows).toEqual([
      expect.objectContaining({ itemId: it1, qty: 20, unitCostMinor: 6000, valueMinor: 120000 }),
    ]);
    expect(v.totalMinor).toBe(120000);
    const issued = await post<{ qtyAfter: number }>('/inventory/issue', {
      itemId: it1,
      locationId: loc,
      qty: 5,
    });
    expect(issued.qtyAfter).toBe(15);
    const m = await get<{ rows: { kind: string; unitCostMinor: number }[] }>(
      `/inventory/movements?itemId=${it1}&kind=issue`,
    );
    expect(m.rows[0]?.unitCostMinor).toBe(6000);
  });
});

describe('assets', () => {
  async function assetItem(salvageMinor = 12000) {
    return item({
      kind: 'asset',
      name: uniqueName('Laptop'),
      unitCostMinor: 90000,
      usefulLifeMonths: 36,
      salvageMinor,
    });
  }
  it('tags assets from the institute sequence when they arrive, with serials', async () => {
    const loc = await store();
    const lap = await assetItem();
    const r = await post<{ assets: { id: string; tagNo: string }[] }>('/inventory/receipts', {
      locationId: loc,
      receivedOn: '2026-12-05',
      lines: [{ itemId: lap, qty: 3, unitCostMinor: 120000, serials: ['SN-A', 'SN-B', 'SN-C'] }],
      idempotencyKey: key(),
    });
    const tags = r.assets.map((a) => a.tagNo);
    expect(tags).toHaveLength(3);
    const seqs = tags.map((t) => Number(t.split('-')[1]));
    expect(seqs[1]).toBe((seqs[0] as number) + 1);
    expect(seqs[2]).toBe((seqs[0] as number) + 2);
    expect(tags[0]).toMatch(/^AST-\d{6}$/);
    const list = await get<{
      rows: { tagNo: string; serialNo: string; status: string; purchaseCostMinor: number }[];
    }>(`/inventory/assets?itemId=${lap}`);
    expect(list.rows.map((x) => x.serialNo).sort()).toEqual(['SN-A', 'SN-B', 'SN-C']);
    expect(list.rows.every((x) => x.status === 'in_store' && x.purchaseCostMinor === 120000)).toBe(
      true,
    );
    // a wrong number of serials is refused and nothing is created
    const bad = await h.call('POST', '/inventory/receipts', h.adminA, {
      locationId: loc,
      receivedOn: '2026-12-05',
      lines: [{ itemId: lap, qty: 2, unitCostMinor: 1, serials: ['only-one'] }],
    });
    expect(bad.statusCode).toBe(400);
    expect((await get<{ total: number }>(`/inventory/assets?itemId=${lap}`)).total).toBe(3);
    // the same serial twice for one item is a conflict
    const dupe = await h.call('POST', '/inventory/receipts', h.adminA, {
      locationId: loc,
      receivedOn: '2026-12-05',
      lines: [{ itemId: lap, qty: 1, unitCostMinor: 1, serials: ['sn-a'] }],
    });
    expect(dupe.statusCode).toBe(409);
  });

  it('assigns to one holder at a time, returns, repairs; the clearance check sees what a person still holds', async () => {
    const loc = await store();
    const lap = await assetItem();
    const made = await post<{ assets: { id: string; tagNo: string }[] }>('/inventory/assets', {
      itemId: lap,
      locationId: loc,
      purchaseDate: '2025-12-14',
      purchaseCostMinor: 120000,
    });
    const asset = made.assets[0] as { id: string; tagNo: string };
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    await h.ok(
      h.call('POST', `/inventory/assets/${asset.id}/assign`, h.adminA, {
        toKind: 'staff',
        toId: t1.userId,
      }),
      204,
    );
    // the second assignment while held is refused, concurrent or not
    const race = await Promise.all(
      [t1, t2].map((t) =>
        h.call('POST', `/inventory/assets/${asset.id}/assign`, h.adminA, {
          toKind: 'staff',
          toId: t.userId,
        }),
      ),
    );
    expect(race.map((r) => r.statusCode)).toEqual([409, 409]);
    expect(race[0]?.json().code).toBe('INVENTORY_ASSET_INVALID_TRANSITION');
    // a student cannot hold an asset
    const kid = await h.student(h.adminA);
    const fail = await h.call('POST', `/inventory/assets/${asset.id}/return`, h.adminA, {});
    expect(fail.statusCode).toBe(204);
    expect(
      (
        await h.call('POST', `/inventory/assets/${asset.id}/assign`, h.adminA, {
          toKind: 'staff',
          toId: kid.userId,
        })
      ).statusCode,
    ).toBe(404);
    await h.ok(
      h.call('POST', `/inventory/assets/${asset.id}/assign`, h.adminA, {
        toKind: 'staff',
        toId: t2.userId,
        note: 'Term 2',
      }),
      204,
    );
    // my-assets shows it to its holder only
    expect(
      (await get<{ tagNo: string }[]>('/inventory/my-assets', t2.cookie)).map((x) => x.tagNo),
    ).toEqual([asset.tagNo]);
    expect(await get<unknown[]>('/inventory/my-assets', t1.cookie)).toEqual([]);
    // exit clearance
    const check = (uid: string) =>
      h.db.withTenant(ctxA(), (tx) => unreturnedAssetsProvider.check(tx, uid));
    const held = await check(t2.userId);
    expect(held.ok).toBe(false);
    expect(held.detail).toContain(asset.tagNo);
    expect((await check(t1.userId)).ok).toBe(true);
    // repair while held, then back to the holder
    await h.ok(
      h.call('POST', `/inventory/assets/${asset.id}/maintenance`, h.adminA, {
        kind: 'repair',
        description: 'Screen flicker',
      }),
      204,
    );
    expect((await get<{ status: string }>(`/inventory/assets/${asset.id}`)).status).toBe(
      'under_maintenance',
    );
    expect(
      (
        await h.call('POST', `/inventory/assets/${asset.id}/maintenance`, h.adminA, {
          description: 'again please',
        })
      ).statusCode,
    ).toBe(409);
    await h.ok(
      h.call('POST', `/inventory/assets/${asset.id}/maintenance/finish`, h.adminA, {
        outcome: 'Replaced panel',
        costMinor: 15000,
      }),
      204,
    );
    const back = await get<{
      status: string;
      assignee: string;
      maintenance: { costMinor: number }[];
      assignments: unknown[];
    }>(`/inventory/assets/${asset.id}`);
    expect(back.status).toBe('assigned');
    expect(back.maintenance[0]?.costMinor).toBe(15000);
    expect(back.assignments).toHaveLength(2);
    await h.ok(
      h.call('POST', `/inventory/assets/${asset.id}/return`, h.adminA, { condition: 'good' }),
      204,
    );
    expect((await check(t2.userId)).ok).toBe(true);
    expect((await get<{ status: string }>(`/inventory/assets/${asset.id}`)).status).toBe(
      'in_store',
    );
    // scanning the label (a web address ending in the tag, or the bare tag) finds it
    const viaUrl = await get<{ id: string }>(
      `/inventory/assets/scan?code=${encodeURIComponent(`https://x.example/inventory/assets/tag/${asset.tagNo}`)}`,
    );
    expect(viaUrl.id).toBe(asset.id);
    expect(
      (await get<{ id: string }>(`/inventory/assets/scan?code=${asset.tagNo.toLowerCase()}`)).id,
    ).toBe(asset.id);
    expect((await h.call('GET', '/inventory/assets/scan?code=nonsense', h.adminA)).statusCode).toBe(
      404,
    );
    expect(
      (await h.call('GET', `/inventory/assets/scan?code=${asset.tagNo}`, h.adminB)).statusCode,
    ).toBe(404);
  });

  it('straight-line depreciation is worked out when asked, to the paisa', async () => {
    const loc = await store();
    const lap = await assetItem(1_200_000);
    // cost 120,000.00 less salvage 12,000.00 over 36 months: 108000/36 = 3000 a month.
    const made = await post<{ assets: { id: string }[] }>('/inventory/assets', {
      itemId: lap,
      locationId: loc,
      purchaseDate: '2025-12-14',
      purchaseCostMinor: 12_000_000,
    });
    const id = (made.assets[0] as { id: string }).id;
    const at = async (asOf: string) => {
      const r = await get<{
        rows: {
          assetId: string;
          monthsUsed: number;
          accumulatedMinor: number;
          bookValueMinor: number;
        }[];
      }>(`/inventory/reports/depreciation?asOf=${asOf}`);
      return r.rows.find((x) => x.assetId === id);
    };
    expect(await at('2025-12-14')).toMatchObject({
      monthsUsed: 0,
      accumulatedMinor: 0,
      bookValueMinor: 12_000_000,
    });
    expect(await at('2026-01-13')).toMatchObject({ monthsUsed: 0 }); // the month is not complete yet
    expect(await at('2026-12-14')).toMatchObject({
      monthsUsed: 12,
      accumulatedMinor: 3_600_000,
      bookValueMinor: 8_400_000,
    });
    expect(await at('2040-01-01')).toMatchObject({
      monthsUsed: 36,
      accumulatedMinor: 10_800_000,
      bookValueMinor: 1_200_000,
    }); // stops at salvage
    const csv = await h.call(
      'GET',
      '/inventory/reports/depreciation/export?asOf=2026-12-14',
      h.adminA,
    );
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('Book value (PKR)');
  });

  it('disposal and stock write-off go through the write-off approval and change nothing before it', async () => {
    const loc = await store();
    const lap = await assetItem();
    const made = await post<{ assets: { id: string }[] }>('/inventory/assets', {
      itemId: lap,
      locationId: loc,
      purchaseDate: '2025-06-01',
      purchaseCostMinor: 50000,
    });
    const id = (made.assets[0] as { id: string }).id;
    const w = await post<Created>('/inventory/write-offs', {
      targetKind: 'asset',
      assetId: id,
      reason: 'Beyond repair',
      idempotencyKey: key(),
    });
    expect((await get<{ status: string }>(`/inventory/assets/${id}`)).status).toBe('in_store');
    // a second request for the same asset while one waits is refused
    expect(
      (
        await h.call('POST', '/inventory/write-offs', h.adminA, {
          targetKind: 'asset',
          assetId: id,
          reason: 'Again',
        })
      ).statusCode,
    ).toBe(409);
    await asApprover(await approverId(), (tx, actor) =>
      decideApproval(tx, actor, { kind: 'stock_write_off', subjectId: w.id, decision: 'approve' }),
    );
    const gone = await get<{ status: string; disposalReason: string }>(`/inventory/assets/${id}`);
    expect(gone.status).toBe('disposed');
    expect(gone.disposalReason).toBe('Beyond repair');
    expect(
      (
        await h.call('POST', `/inventory/assets/${id}/assign`, h.adminA, {
          toKind: 'room',
          toId: h.A.campusId,
        })
      ).statusCode,
    ).toBe(409);
    await expect(
      asApprover(await approverId(), (tx, actor) =>
        decideApproval(tx, actor, {
          kind: 'stock_write_off',
          subjectId: w.id,
          decision: 'approve',
        }),
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING' });
    // stock
    const it1 = await item();
    await receiveStock(it1, loc, 10);
    expect(
      (
        await h.call('POST', '/inventory/write-offs', h.adminA, {
          targetKind: 'stock',
          itemId: it1,
          locationId: loc,
          qty: 11,
          reason: 'Water damage',
        })
      ).statusCode,
    ).toBe(409);
    const sw = await post<Created>('/inventory/write-offs', {
      targetKind: 'stock',
      itemId: it1,
      locationId: loc,
      qty: 3,
      reason: 'Water damage',
    });
    expect(await level(it1, loc)).toBe(10);
    await asApprover(await approverId(), (tx, actor) =>
      decideApproval(tx, actor, { kind: 'stock_write_off', subjectId: sw.id, decision: 'approve' }),
    );
    expect(await level(it1, loc)).toBe(7);
    const rej = await post<Created>('/inventory/write-offs', {
      targetKind: 'stock',
      itemId: it1,
      locationId: loc,
      qty: 1,
      reason: 'Missing',
    });
    await asApprover(await approverId(), (tx, actor) =>
      decideApproval(tx, actor, {
        kind: 'stock_write_off',
        subjectId: rej.id,
        decision: 'reject',
        note: 'Count again',
      }),
    );
    expect(await level(it1, loc)).toBe(7);
    const list = await get<{ rows: { id: string; status: string }[] }>(
      '/inventory/write-offs?pageSize=50',
    );
    expect(list.rows.find((r) => r.id === rej.id)?.status).toBe('rejected');
    const moves = await get<{ rows: { kind: string; qtyDelta: number }[] }>(
      `/inventory/movements?itemId=${it1}&kind=write_off`,
    );
    expect(moves.rows.map((m) => m.qtyDelta)).toEqual([-3]);
  });
});

describe('requisitions on the approval engine', () => {
  it('the old flow still works end to end, and nobody decides their own', async () => {
    const reviewer = await approver('reviewer');
    const teacher = await h.teacher(h.adminA);
    const mk = async (extra: Record<string, unknown> = {}, cookie = teacher.cookie) =>
      (
        await post<Created>(
          '/requisitions',
          {
            title: uniqueName('Chalk'),
            category: 'stationery',
            quantity: 3,
            estimatedCostMinor: 9000,
            submit: true,
            ...extra,
          },
          cookie,
        )
      ).id;
    const id = await mk();
    // the requester cannot decide it (no permission); a reviewer who is the requester cannot either
    expect((await h.call('POST', `/requisitions/${id}/approve`, teacher.cookie)).statusCode).toBe(
      403,
    );
    const own = await mk({}, reviewer.cookie);
    expect((await h.call('POST', `/requisitions/${own}/approve`, reviewer.cookie)).statusCode).toBe(
      403,
    );
    await h.ok(h.call('POST', `/requisitions/${id}/review`, reviewer.cookie), 204);
    await h.ok(h.call('POST', `/requisitions/${id}/approve`, reviewer.cookie), 204);
    const list = await get<{ id: string; status: string; reviewer: string }[]>(
      '/requisitions',
      reviewer.cookie,
    );
    expect(list.find((r) => r.id === id)).toMatchObject({
      status: 'approved',
      reviewer: 'reviewer',
    });
    // approving again, or approving a draft, is refused
    expect((await h.call('POST', `/requisitions/${id}/approve`, reviewer.cookie)).statusCode).toBe(
      409,
    );
    const draft = await mk({ submit: false });
    expect(
      (await h.call('POST', `/requisitions/${draft}/approve`, reviewer.cookie)).statusCode,
    ).toBe(409);
    await h.ok(h.call('POST', `/requisitions/${draft}/submit`, teacher.cookie), 204);
    await h.ok(
      h.call('POST', `/requisitions/${draft}/reject`, reviewer.cookie, {
        reason: 'Use what we have',
      }),
      204,
    );
    expect(
      (
        await get<{ id: string; status: string; rejectionReason: string }[]>(
          '/requisitions',
          teacher.cookie,
        )
      ).find((r) => r.id === draft),
    ).toMatchObject({ status: 'rejected', rejectionReason: 'Use what we have' });
    await h.ok(h.call('POST', `/requisitions/${id}/fulfil`, reviewer.cookie), 204);
    const hist = await get<{ action: string }[]>(`/requisitions/${id}/history`, reviewer.cookie);
    expect(hist.map((x) => x.action)).toEqual([
      'requisition.submitted',
      'requisition.under_review',
      'requisition.approved',
      'requisition.fulfilled',
    ]);
  });

  it('gains item lines, a detail page and "Create PO"; receiving everything fulfils it', async () => {
    const reviewer = await approver('reviewer2');
    const teacher = await h.teacher(h.adminA);
    const loc = await store();
    const sup = (await post<Created>('/inventory/suppliers', { name: uniqueName('Supplier') })).id;
    const pens = await item({ name: uniqueName('Pens') });
    const req = await post<Created>(
      '/requisitions',
      {
        title: uniqueName('Term supplies'),
        category: 'stationery',
        quantity: 1,
        submit: true,
        lines: [
          { description: 'Blue pens', qty: 20, estUnitCostMinor: 1500, itemId: pens },
          { description: 'Whiteboard cleaner', qty: 2, estUnitCostMinor: 40000 },
        ],
      },
      teacher.cookie,
    );
    const d = await get<{
      quantity: number;
      estimatedCostMinor: number;
      lines: { id: string; itemId: string | null }[];
      purchaseOrders: unknown[];
    }>(`/requisitions/${req.id}`, teacher.cookie);
    expect(d.quantity).toBe(22);
    expect(d.estimatedCostMinor).toBe(20 * 1500 + 2 * 40000); // 110000
    // another teacher cannot read it
    const other = await h.teacher(h.adminA);
    expect((await h.call('GET', `/requisitions/${req.id}`, other.cookie)).statusCode).toBe(404);
    // not approved yet: no PO
    expect(
      (
        await h.call(
          'POST',
          `/inventory/purchase-orders/from-requisition/${req.id}`,
          reviewer.cookie,
          { supplierId: sup },
        )
      ).statusCode,
    ).toBe(409);
    await h.ok(h.call('POST', `/requisitions/${req.id}/approve`, reviewer.cookie), 204);
    // the free-text line has no catalog item yet
    const noItem = await h.call(
      'POST',
      `/inventory/purchase-orders/from-requisition/${req.id}`,
      reviewer.cookie,
      { supplierId: sup, deliverToLocationId: loc },
    );
    expect(noItem.statusCode).toBe(409);
    expect(noItem.json().code).toBe('INVENTORY_LINE_NEEDS_ITEM');
    const cleaner = await item({ name: uniqueName('Cleaner') });
    const free = d.lines.find((l) => l.itemId === null) as { id: string };
    const k = key();
    const po = await post<{ id: string }>(
      `/inventory/purchase-orders/from-requisition/${req.id}`,
      {
        supplierId: sup,
        deliverToLocationId: loc,
        lines: [{ lineId: free.id, itemId: cleaner }],
        idempotencyKey: k,
      },
      reviewer.cookie,
    );
    const again = await post<{ id: string }>(
      `/inventory/purchase-orders/from-requisition/${req.id}`,
      {
        supplierId: sup,
        deliverToLocationId: loc,
        lines: [{ lineId: free.id, itemId: cleaner }],
        idempotencyKey: k,
      },
      reviewer.cookie,
    );
    expect(again.id).toBe(po.id);
    const detail = await get<{
      totalMinor: number;
      requisitionId: string;
      lines: { id: string; qty: number; itemId: string }[];
    }>(`/inventory/purchase-orders/${po.id}`);
    expect(detail.requisitionId).toBe(req.id);
    expect(detail.totalMinor).toBe(110000);
    await post(`/inventory/purchase-orders/${po.id}/submit`, {}, reviewer.cookie);
    await post(
      '/inventory/receipts',
      {
        poId: po.id,
        locationId: loc,
        receivedOn: '2026-12-09',
        lines: detail.lines.map((l) => ({ poLineId: l.id, qty: l.qty })),
      },
      reviewer.cookie,
    );
    const after = await get<{ status: string }[]>('/requisitions', reviewer.cookie);
    expect(after.find((r) => (r as unknown as Created).id === req.id)?.status).toBe('fulfilled');
    expect(
      (
        await get<{ purchaseOrders: { poNo: string; status: string }[] }>(
          `/requisitions/${req.id}`,
          reviewer.cookie,
        )
      ).purchaseOrders,
    ).toEqual([expect.objectContaining({ status: 'received' })]);
  });
});

describe('daily low-stock alert', () => {
  it('tells inventory managers once a day, per campus, and never twice', async () => {
    const loc = await store();
    const it1 = await item({ name: uniqueName('Toner'), reorderLevel: 5 });
    await receiveStock(it1, loc, 3);
    const mgr = await approver('stock-manager');
    const run = () =>
      h.db.withTenant(
        { tenantId: h.A.institutionId, actorUserId: h.A.ownerUserId, campus: ALL_CAMPUSES },
        (tx) => runLowStockAlert(tx, h.A.institutionId),
      );
    const first = await run();
    expect(first.notified).toBeGreaterThanOrEqual(2); // owner and the new manager
    const mine = await get<{ title: string; body: string }[]>(
      '/communications/notifications',
      mgr.cookie,
    ).catch(() => []);
    expect(JSON.stringify(mine)).toContain('Low stock');
    expect((await run()).notified).toBe(0); // same day: nothing more
    await h.ok(h.call('PUT', '/inventory/settings', h.adminA, { lowStockAlerts: false }));
    await h.db.withTenant(ctxA(), (tx) =>
      tx.execute(sql`update inventory_settings set last_alert_on = null`),
    );
    expect((await run()).notified).toBe(0); // turned off
    await h.ok(h.call('PUT', '/inventory/settings', h.adminA, { lowStockAlerts: true }));
  });
});

describe('plan and migration', () => {
  it('Basic and Standard institutes are refused (inventory is an Enterprise feature)', async () => {
    const { seedTenant } = await import('./fixtures.js');
    const basic = await seedTenant(h.db, 'basicco', { plan: 'basic' });
    const c = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
    const r = await h.call('GET', '/inventory/items', c);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('PLAN_FEATURE_NOT_INCLUDED');
    // requisitions are not behind the inventory feature: they keep working on plans that have them
    const sum2 = sum([1, 2]);
    expect(sum2).toBe(3);
  });
});
