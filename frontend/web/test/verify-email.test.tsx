import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VerifyEmailForm } from '../app/verify-email/verify-email-form';
import { digits, liveCode, rememberCode } from '../lib/email-code';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh: vi.fn() }) }));

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const answer = (status: number, body: object = {}, headers: Record<string, string> = {}) =>
  vi.fn(
    async () => new Response(status === 204 ? null : JSON.stringify(body), { status, headers }),
  );

describe('emailed codes', () => {
  it('takes a pasted code with spaces and forgets an expired one', () => {
    expect(digits(' 482 913 ')).toBe('482913');
    rememberCode('k', { email: 'a@b.test', at: Date.now() - 11 * 60_000 });
    expect(liveCode('k')).toBeNull();
  });

  it('returns to the code box after a reload, for that account only', async () => {
    rememberCode('verify:u1', { email: 'home@b.test', at: Date.now() });
    const { unmount } = render(<VerifyEmailForm userId="u1" canDefer overdue={false} />);
    expect(await screen.findByLabelText(/6-digit code/i)).toBeDefined();
    expect(screen.getByRole('button', { name: /send a new code \(\d+s\)/i })).toBeDefined();
    unmount();
    render(<VerifyEmailForm userId="u2" canDefer overdue={false} />);
    expect(screen.getByLabelText('Email')).toBeDefined();
  });

  it('says how long to wait, and offers "Do this later" only while it may', async () => {
    vi.stubGlobal('fetch', answer(429, { code: 'RATE_LIMITED' }, { 'retry-after': '720' }));
    const { unmount } = render(<VerifyEmailForm userId="u1" canDefer overdue={false} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'home@b.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect((await screen.findByRole('alert')).textContent).toContain('in 12 minutes');
    unmount();
    const overdue = render(<VerifyEmailForm userId="u1" canDefer={false} overdue />);
    expect(screen.getByRole('button', { name: /sign out/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Do this later' })).toBeNull();
    expect(screen.getByText(/your 7 days are over/i)).toBeDefined();
    overdue.unmount();
    // During the 7 days the person came from the portal and can go back.
    render(<VerifyEmailForm userId="u1" canDefer={false} overdue={false} />);
    expect(screen.getByRole('link', { name: /back to portal/i }).getAttribute('href')).toBe(
      '/dashboard',
    );
  });

  it('puts it off and opens the portal', async () => {
    const fetch = answer(200, { dueAt: '2027-01-01T00:00:00Z' });
    vi.stubGlobal('fetch', fetch);
    render(<VerifyEmailForm userId="u1" canDefer overdue={false} />);
    vi.stubGlobal('location', { assign: replace });
    fireEvent.click(screen.getByRole('button', { name: 'Do this later' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
    expect(fetch).toHaveBeenCalledWith('/api/auth/contact-email/later', expect.anything());
  });
});
