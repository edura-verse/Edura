import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
const send = vi.fn();
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: (...a: unknown[]) => send(...a),
}));

import { NotificationPrefs } from '../app/(app)/account/notification-prefs';
import { SandboxBanner, StatusPill } from '../app/(app)/communications/hub-ui';

const prefs = [
  { channel: 'email' as const, optedOut: false, available: true, contactOnFile: true },
  { channel: 'sms' as const, optedOut: false, available: false, contactOnFile: true },
  { channel: 'whatsapp' as const, optedOut: true, available: true, contactOnFile: false },
];

it('a delivery state is always words: delivered, failed, unknown', () => {
  render(
    <>
      <StatusPill status="delivered" />
      <StatusPill status="failed" />
      <StatusPill status="unknown" />
      <StatusPill status="sent" />
    </>,
  );
  expect(screen.getByText('Delivered')).toBeTruthy();
  expect(screen.getByText('Failed')).toBeTruthy();
  // "sent" never reads as delivered: it says a receipt is still missing
  expect(screen.getByText('Sent, no receipt yet')).toBeTruthy();
  expect(screen.getByText('Unknown, no receipt')).toBeTruthy();
});

it('the sandbox banner says nothing is really sent', () => {
  render(<SandboxBanner />);
  expect(screen.getByRole('status').textContent).toContain('Test mode');
  expect(screen.getByRole('status').textContent).toContain('nothing is sent');
});

it('preferences: each outside channel is a switch, with the reason when it cannot work', () => {
  render(<NotificationPrefs prefs={prefs} />);
  const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
  expect(boxes.map((b) => b.checked)).toEqual([true, true, false]); // opted out = off
  expect(screen.getByText(/has not switched this on yet/)).toBeTruthy();
  expect(screen.getByText(/No phone number on file/)).toBeTruthy();
});

it('preferences: turning a channel off saves optedOut=true, a refusal puts the switch back', async () => {
  send.mockResolvedValueOnce({ ok: true, data: {} });
  render(<NotificationPrefs prefs={prefs} />);
  await userEvent.click(screen.getByLabelText(/^Email/));
  expect(send).toHaveBeenCalledWith('PUT', '/communications/preferences/email', {
    optedOut: true,
  });
  await waitFor(() => expect(refresh).toHaveBeenCalled());

  send.mockResolvedValueOnce({ ok: false, data: { code: 'SOMETHING_WRONG' } });
  await userEvent.click(screen.getByLabelText(/^SMS/));
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect((screen.getByLabelText(/^SMS/) as HTMLInputElement).checked).toBe(true);
});
