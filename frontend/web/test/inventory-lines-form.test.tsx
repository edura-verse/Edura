import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
const send = vi.fn();
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: (...a: unknown[]) => send(...a),
}));

import { LinesForm } from '../app/(app)/inventory/lines-form';
import { NAV, visible } from '../app/(app)/nav-config';
import { messageFor } from '../lib/client';

beforeEach(() => {
  send.mockReset();
  push.mockReset();
});

describe('LinesForm (purchase orders, receipts, stock counts)', () => {
  it('sends the typed fields and lines as one body: rupees become paisa, ids stay fixed, one idempotency key', async () => {
    send.mockResolvedValue({ ok: true, data: { id: 'po-1' } });
    const user = userEvent.setup();
    render(
      <LinesForm
        endpoint="/inventory/purchase-orders"
        idempotent
        goto="/inventory/purchase-orders/{id}"
        head={[{ name: 'notes', label: 'Notes' }]}
        cols={[
          {
            name: 'itemId',
            label: 'Item',
            type: 'select',
            options: [{ value: 'i1', label: 'Pens' }],
          },
          { name: 'qty', label: 'Quantity', type: 'number', min: 1 },
          { name: 'unitCostMinor', label: 'Cost each (PKR)', type: 'number', money: true },
        ]}
        initial={[{ values: {} }]}
        submit="Save"
      />,
    );
    await user.type(screen.getByLabelText(/^Notes/), 'Term 2');
    await user.selectOptions(screen.getByLabelText('Item, line 1'), 'i1');
    await user.type(screen.getByLabelText('Quantity, line 1'), '12');
    await user.type(screen.getByLabelText('Cost each (PKR), line 1'), '12.50');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(send).toHaveBeenCalledTimes(1);
    const [method, url, body] = send.mock.calls[0] as [string, string, Record<string, unknown>];
    expect(method).toBe('POST');
    expect(url).toBe('/inventory/purchase-orders');
    expect(body).toMatchObject({
      notes: 'Term 2',
      lines: [{ itemId: 'i1', qty: 12, unitCostMinor: 1250 }],
    });
    expect(String(body.idempotencyKey)).toMatch(/^[0-9a-f-]{36}$/);
    expect(push).toHaveBeenCalledWith('/inventory/purchase-orders/po-1');
    // a second click with a failure in between reuses the same key (a retry, not a new order)
    send.mockResolvedValueOnce({ ok: false, data: { code: 'RATE_LIMITED' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const keys = send.mock.calls.map((c) => (c[2] as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  it('adds and removes lines, and refuses to send none', async () => {
    const user = userEvent.setup();
    render(
      <LinesForm
        endpoint="/x"
        head={[]}
        cols={[{ name: 'qty', label: 'Quantity', type: 'number' }]}
        initial={[]}
        submit="Go"
        addLabel="Add"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByRole('alert').textContent).toMatch(/at least one line/i);
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getAllByLabelText(/Quantity, line/)).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Remove line 1' }));
    expect(screen.getAllByLabelText(/Quantity, line/)).toHaveLength(1);
  });

  it('a stock count leaves out items that were not counted and sends fixed ids for the rest', async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    render(
      <LinesForm
        endpoint="/inventory/stock-counts"
        skipBlank
        extra={{ locationId: 'loc1' }}
        head={[]}
        cols={[{ name: 'countedQty', label: 'Counted', type: 'number', min: 0 }]}
        initial={[
          { label: 'Pens', fixed: { itemId: 'a' }, values: {} },
          { label: 'Paper', fixed: { itemId: 'b' }, values: {} },
          { label: 'Chalk', fixed: { itemId: 'c' }, values: {} },
        ]}
        canAdd={false}
        submit="Book"
      />,
    );
    await user.type(screen.getByLabelText('Counted, line 2'), '0'); // zero is a real count
    await user.type(screen.getByLabelText('Counted, line 3'), '7');
    await user.click(screen.getByRole('button', { name: 'Book' }));
    expect(send.mock.calls[0]?.[2]).toMatchObject({
      locationId: 'loc1',
      lines: [
        { itemId: 'b', countedQty: 0 },
        { itemId: 'c', countedQty: 7 },
      ],
    });
  });

  it('serial numbers become a list, split on commas or new lines', async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    render(
      <LinesForm
        endpoint="/inventory/receipts"
        head={[]}
        cols={[{ name: 'serials', label: 'Serials', type: 'list' }]}
        initial={[{ fixed: { poLineId: 'p1' }, values: {} }]}
        canAdd={false}
        submit="Book"
      />,
    );
    await user.type(screen.getByLabelText('Serials, line 1'), 'SN1, SN2 ,SN3');
    await user.click(screen.getByRole('button', { name: 'Book' }));
    expect(send.mock.calls[0]?.[2]).toMatchObject({
      lines: [{ poLineId: 'p1', serials: ['SN1', 'SN2', 'SN3'] }],
    });
  });
});

describe('inventory menu and messages', () => {
  const admin = NAV.find((g) => g.label === 'Admin')?.items ?? [];
  it('shows the Inventory entries only with the Enterprise feature AND the permission', () => {
    const labels = (perms: string[], features: string[]) =>
      visible(admin, perms, ['x'], features).map((i) => i.label);
    expect(labels(['inventory:read'], ['inventory'])).toContain('Item Catalog');
    expect(labels(['inventory:read'], [])).not.toContain('Item Catalog'); // Basic / Standard plan
    expect(labels([], ['inventory'])).not.toContain('Item Catalog'); // no permission
    // reading is not writing: the stock-moving pages need manage
    expect(labels(['inventory:read'], ['inventory'])).not.toContain('Receive Stock');
    expect(labels(['inventory:read', 'inventory:manage'], ['inventory'])).toContain(
      'Receive Stock',
    );
  });
  it('My Assets is for staff, not students or guardians', () => {
    const mine = NAV.find((g) => g.label === 'My Account')?.items ?? [];
    expect(
      visible(mine, ['requisitions:request'], ['teacher'], ['inventory']).map((i) => i.label),
    ).toContain('My Assets');
    expect(visible(mine, [], ['student'], ['inventory']).map((i) => i.label)).not.toContain(
      'My Assets',
    );
  });
  it('explains the stock errors in plain words', () => {
    expect(messageFor('INVENTORY_INSUFFICIENT_STOCK')).toMatch(/not enough stock/i);
    expect(messageFor('INVENTORY_ASSET_INVALID_TRANSITION')).toMatch(/return it/i);
  });
});
