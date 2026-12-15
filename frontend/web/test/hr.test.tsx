import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
const send = vi.fn();
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: (...a: unknown[]) => send(...a),
}));

import { CycleForm } from '../app/(app)/hr/appraisals/cycle-form';
import { LeaveApplyForm } from '../app/(app)/leave/leave-apply';
import { NAV, visible } from '../app/(app)/nav-config';
import { messageFor } from '../lib/client';

beforeEach(() => {
  send.mockReset();
  push.mockReset();
});

const TYPES = [
  { id: 't1', name: 'Casual', paid: true, halfDayAllowed: true, documentAfterDays: null },
  { id: 't2', name: 'Sick', paid: true, halfDayAllowed: false, documentAfterDays: 2 },
];

describe('My Leave form', () => {
  it('sends one application with a stable idempotency key and returns to My Leave', async () => {
    send.mockResolvedValue({ ok: true, data: {} });
    render(<LeaveApplyForm types={TYPES} today="2026-12-14" />);
    await userEvent.click(screen.getByRole('button', { name: 'Apply for leave' }));
    expect(send).toHaveBeenCalledTimes(1);
    const [method, path, body] = send.mock.calls[0] as [string, string, Record<string, unknown>];
    expect([method, path]).toEqual(['POST', '/me/leave/applications']);
    expect(body).toMatchObject({ leaveTypeId: 't1', from: '2026-12-14', to: '2026-12-14' });
    expect(String(body.idempotencyKey).length).toBeGreaterThan(8);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/leave'));
  });

  it('offers a half day only for one-day leave on a type that allows it', () => {
    render(<LeaveApplyForm types={TYPES} today="2026-12-14" />);
    expect(screen.getByLabelText('Half day only')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-16' } });
    expect(screen.queryByLabelText('Half day only')).toBeNull();
    fireEvent.change(screen.getByLabelText('Leave type'), { target: { value: 't2' } });
    expect(screen.queryByLabelText('Half day only')).toBeNull();
    // The sick type asks for a document after 2 days.
    expect(screen.getByText(/longer than 2 days/)).toBeTruthy();
  });

  it('shows the server refusal in words and stays on the page', async () => {
    send.mockResolvedValue({ ok: false, data: { code: 'LEAVE_INSUFFICIENT_BALANCE' } });
    render(<LeaveApplyForm types={TYPES} today="2026-12-14" />);
    await userEvent.click(screen.getByRole('button', { name: 'Apply for leave' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/balance|days/i);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('Appraisal cycle form', () => {
  it('blocks saving until the weights add up to exactly 100%', async () => {
    render(<CycleForm />);
    const save = screen.getByRole('button', { name: 'Create cycle' }) as HTMLButtonElement;
    expect(screen.getByRole('status').textContent).toMatch(/100%/);
    expect(save.disabled).toBe(false);
    const weights = screen.getAllByLabelText('Weight (%)');
    fireEvent.change(weights[0], { target: { value: '45' } });
    expect(save.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/105%.*exactly 100%/);
    fireEvent.change(weights[0], { target: { value: '40' } });
    expect(save.disabled).toBe(false);
  });

  it('posts weights as percents and opens the new cycle on its own page', async () => {
    send.mockResolvedValue({ ok: true, data: { id: 'c9' } });
    render(<CycleForm />);
    fireEvent.change(screen.getByLabelText('Cycle name'), { target: { value: 'Annual 2027' } });
    fireEvent.change(screen.getByLabelText('Period starts'), { target: { value: '2027-01-01' } });
    fireEvent.change(screen.getByLabelText('Period ends'), { target: { value: '2027-12-31' } });
    await userEvent.click(screen.getByRole('button', { name: 'Create cycle' }));
    const body = send.mock.calls[0][2] as { criteria: { weightPercent: number }[] };
    expect(body.criteria.map((c) => c.weightPercent)).toEqual([40, 20, 20, 20]);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/hr/appraisals/c9'));
  });
});

describe('HR navigation and messages', () => {
  const all = NAV.flatMap((g) => g.items);
  // Leave pages are on every plan (no feature); the rest of HR needs the hr feature.
  const hrRoot = all.filter((i) => i.href.startsWith('/hr') && i.feature === 'hr');

  it('shows My Leave to staff and hides it from students and guardians', () => {
    const mine = (roles: string[]) =>
      visible(all, [], roles, []).some((i) => i.href === '/leave' && i.label === 'My Leave');
    expect(mine(['teacher'])).toBe(true);
    expect(mine(['student'])).toBe(false);
    expect(mine(['guardian'])).toBe(false);
  });

  it('shows the HR pages only with the permission and the hr plan feature', () => {
    expect(hrRoot.length).toBeGreaterThan(2);
    // the staff's own pages (My Leave, My HR Record) are for every staff member: not what this checks
    const some = (perms: string[], features: string[]) =>
      visible(
        hrRoot.filter((i) => !i.staff),
        perms,
        ['hr'],
        features,
      ).length;
    expect(some(['hr:read', 'hr:manage', 'leave:approve', 'appraisals:manage'], [])).toBe(0);
    expect(some([], ['hr'])).toBe(0);
    expect(some(['hr:read'], ['hr'])).toBeGreaterThan(0);
  });

  it('has words for every new HR error code', () => {
    for (const code of [
      'HR_EXITED_USE_REHIRE',
      'HR_EXIT_NOT_DUE',
      'HR_CLEARANCE_INCOMPLETE',
      'LEAVE_INSUFFICIENT_BALANCE',
      'LEAVE_OVERLAP',
      'LEAVE_NOT_PENDING',
      'LEAVE_OWN_REQUEST',
      'APPRAISAL_LOCKED',
      'APPRAISAL_WEIGHTS',
      'APPRAISAL_INCOMPLETE',
    ])
      expect(messageFor(code)).not.toBe('Something went wrong. Please try again.');
  });
});
