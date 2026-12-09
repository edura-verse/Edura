import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ApiKey, Keys } from '../app/(app)/admin/integrations/keys';

const key = (p: Partial<ApiKey> = {}): ApiKey => ({
  id: 'k1',
  label: 'Accounts',
  prefix: 'edura_sk_abc',
  createdBy: 'Owner',
  createdAt: '2026-12-01T10:00:00Z',
  lastUsedAt: null,
  revokedAt: null,
  scopes: ['fee_vouchers', 'payments'],
  ...p,
});

const server = (usage: unknown[] = []) => {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/usage')) return new Response(JSON.stringify(usage), { status: 200 });
    if (init?.method === 'POST')
      return new Response(JSON.stringify({ id: 'k2', key: 'edura_sk_new' }), { status: 201 });
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe('API keys: what a key reads, and its calls', () => {
  it('six lists start ticked, exam results does not; none ticked cannot create', async () => {
    server();
    render(<Keys initial={[]} />);
    const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
    for (const n of ['Students', 'Staff', 'Classes', 'Attendance', 'Fee vouchers', 'Payments'])
      expect(box(n).checked, n).toBe(true);
    expect(box('Exam results').checked).toBe(false);
    for (const n of ['Students', 'Staff', 'Classes', 'Attendance', 'Fee vouchers', 'Payments'])
      await userEvent.click(box(n));
    await userEvent.type(screen.getByLabelText('Name of this key'), 'ERP');
    expect(screen.getByRole('button', { name: 'Create key' })).toHaveProperty('disabled', true);
  });

  it('sends the ticked lists when creating a key', async () => {
    const f = server();
    render(<Keys initial={[]} />);
    for (const n of ['Students', 'Staff', 'Classes', 'Attendance'])
      await userEvent.click(screen.getByRole('checkbox', { name: n }));
    await userEvent.type(screen.getByLabelText('Name of this key'), 'Fees');
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }));
    const [, init] = f.mock.calls.find(([, i]) => i?.method === 'POST') ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({
      label: 'Fees',
      scopes: ['fee_vouchers', 'payments'],
    });
  });

  it('lists what each key reads and shows its calls', async () => {
    const f = server([{ day: '2026-12-09', endpoint: 'payments', calls: 7 }]);
    render(<Keys initial={[key()]} />);
    expect(screen.getByText('Fee vouchers, Payments')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Usage' }));
    expect(f.mock.calls.some(([u]) => u === '/api/integrations/keys/k1/usage')).toBe(true);
    const table = await screen.findByRole('table', { name: 'Calls by Accounts' });
    expect(within(table).getByText('7')).toBeTruthy();
  });

  it('says so when a key has no calls', async () => {
    server([]);
    render(<Keys initial={[key()]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Usage' }));
    expect(await screen.findByText('No calls in the last 30 days.')).toBeTruthy();
  });
});
