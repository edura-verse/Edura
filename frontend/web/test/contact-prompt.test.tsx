import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactPrompt, type ContactState } from '../app/(app)/contact-prompt';
import { digits, liveCode, rememberCode } from '../lib/email-code';

const assign = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
let view = '/dashboard';
// Leaving the pop-up is a full page load.
beforeEach(() => vi.stubGlobal('location', { assign }));
vi.mock('../app/url-mask', () => ({ useView: () => view }));

beforeAll(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  view = '/dashboard';
  sessionStorage.clear();
  vi.unstubAllGlobals();
  assign.mockClear();
});

const answer = (status: number, body: object = {}, headers: Record<string, string> = {}) =>
  vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(status === 204 ? null : JSON.stringify(body), { status, headers }),
  );
/** What each call sent, as [path, body]. */
const calls = (fetch: ReturnType<typeof answer>) =>
  fetch.mock.calls.map(([url, init]) => [url, init?.body && JSON.parse(init.body as string)]);

/** The server: only a number's own code comes back with the number as it will be stored. */
const server = () =>
  vi.fn(
    async (url: string, _init?: RequestInit) =>
      new Response(
        JSON.stringify(url.endsWith('contact-phone/send') ? { phone: '923001234567' } : {}),
      ),
  );

const nothing = { value: null, locked: false, verified: false };
const contact = (c: Partial<ContactState> = {}): ContactState => ({
  email: nothing,
  phone: nothing,
  whatsappCodes: true,
  requested: { email: null, phone: null },
  ...c,
});
const office: ContactState = contact({
  email: { value: 'teacher@school.test', locked: true, verified: false },
  phone: { value: '+923001234567', locked: true, verified: false },
});

const prompt = (p: Partial<Parameters<typeof ContactPrompt>[0]> = {}) => (
  <ContactPrompt userId="u1" contact={contact()} locked canDefer dueDay={null} {...p} />
);
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = () => {
  type(/^email/i, 'Home@B.test');
  type(/whatsapp number/i, '0300 1234567');
};
const enterCode = async (heading: string, value: string) => {
  await screen.findByRole('heading', { name: heading });
  type(/6-digit code/i, value);
  press('Confirm and continue');
};

describe('email and number at first sign-in', () => {
  it('takes a pasted code with spaces and forgets an expired one', () => {
    expect(digits(' 482 913 ')).toBe('482913');
    rememberCode('k', { email: 'a@b.test', at: Date.now() - 11 * 60_000 });
    expect(liveCode('k')).toBeNull();
  });

  it('opens by itself with both fields and cannot be escaped', () => {
    render(prompt());
    const dialog = screen.getByRole('dialog');
    expect(screen.getByLabelText(/^email/i)).toBeDefined();
    expect(screen.getByLabelText(/whatsapp number/i)).toBeDefined();
    expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined();
  });

  it('checks the email, then the number on WhatsApp', async () => {
    const fetch = server();
    vi.stubGlobal('fetch', fetch);
    render(prompt());
    fill();
    press('Send code');
    await screen.findByText('Code 1 of 2');
    await enterCode('Check your email.', '111 111');
    await screen.findByText('Code 2 of 2');
    expect(assign).not.toHaveBeenCalled();
    await enterCode('Check WhatsApp.', '222222');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/dashboard'));
    expect(calls(fetch)).toEqual([
      ['/api/auth/contact-email/send', { email: 'home@b.test' }],
      ['/api/auth/contact-email/confirm', { email: 'home@b.test', code: '111111' }],
      ['/api/auth/contact-phone/send', { phone: '0300 1234567' }],
      ['/api/auth/contact-phone/confirm', { phone: '923001234567', code: '222222' }],
    ]);
  });

  it('returns to the second code after a reload', async () => {
    vi.stubGlobal('fetch', server());
    const { unmount } = render(prompt());
    fill();
    press('Send code');
    await enterCode('Check your email.', '111111');
    await screen.findByRole('heading', { name: 'Check WhatsApp.' });
    unmount();
    // The page is drawn again with the email now confirmed.
    render(
      prompt({
        contact: contact({ email: { value: 'home@b.test', locked: false, verified: true } }),
      }),
    );
    await screen.findByRole('heading', { name: 'Check WhatsApp.' });
    expect(screen.getByText('Code 2 of 2')).toBeDefined();
    expect(screen.getByText('+92 300 1234567')).toBeDefined();
  });

  it('asks only for what is still unconfirmed', () => {
    render(
      prompt({
        contact: contact({ email: { value: 'home@b.test', locked: false, verified: true } }),
      }),
    );
    expect(screen.getByRole('heading', { name: 'Confirm your number.' })).toBeDefined();
    expect(screen.queryByLabelText(/^email/i)).toBeNull();
  });

  it('does not let the values the school added be edited', async () => {
    const fetch = answer(204);
    vi.stubGlobal('fetch', fetch);
    render(prompt({ contact: office }));
    expect((screen.getByLabelText(/^email/i) as HTMLInputElement).readOnly).toBe(true);
    expect((screen.getByLabelText(/whatsapp number/i) as HTMLInputElement).value).toBe(
      '+92 300 1234567',
    );
    press('Send code');
    await screen.findByRole('heading', { name: 'Check your email.' });
    expect(screen.queryByRole('button', { name: 'Change the email' })).toBeNull();
    expect(calls(fetch)).toEqual([
      ['/api/auth/contact-email/send', { email: 'teacher@school.test' }],
    ]);
  });

  it('sends a wrong value to the Super Admin', async () => {
    const fetch = answer(204);
    vi.stubGlobal('fetch', fetch);
    render(prompt({ contact: office }));
    press('Ask to change the email');
    expect(screen.getByRole('heading', { name: 'Ask to change your email.' })).toBeDefined();
    type(/correct email/i, 'right@school.test');
    press('Send request');
    expect((await screen.findByRole('status')).textContent).toContain(
      'Asked to change your email to right@school.test. Waiting for the Super Admin.',
    );
    expect(calls(fetch)).toEqual([
      ['/api/auth/contact-change', { field: 'email', value: 'right@school.test' }],
    ]);
  });

  it('only saves the number where there is no WhatsApp', async () => {
    const fetch = answer(204);
    vi.stubGlobal('fetch', fetch);
    render(prompt({ contact: contact({ whatsappCodes: false }) }));
    type(/^email/i, 'home@b.test');
    type(/phone number/i, '0300 1234567');
    press('Send code');
    await enterCode('Check your email.', '111111');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/dashboard'));
    expect(calls(fetch)).toEqual([
      ['/api/auth/contact-email/send', { email: 'home@b.test', phone: '0300 1234567' }],
      [
        '/api/auth/contact-email/confirm',
        { email: 'home@b.test', code: '111111', phone: '0300 1234567' },
      ],
    ]);
  });

  it('says how long to wait', async () => {
    vi.stubGlobal('fetch', answer(429, { code: 'RATE_LIMITED' }, { 'retry-after': '720' }));
    render(prompt());
    fill();
    press('Send code');
    expect((await screen.findByRole('alert')).textContent).toContain('in 12 minutes');
  });

  it('puts it off and opens the portal', async () => {
    const fetch = answer(200, { dueAt: '2027-01-01T00:00:00Z' });
    vi.stubGlobal('fetch', fetch);
    render(prompt());
    press('Do this later');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/dashboard'));
    expect(fetch).toHaveBeenCalledWith('/api/auth/contact-email/later', expect.anything());
  });

  it('has no "later" once the 7 days are over', () => {
    render(prompt({ canDefer: false }));
    expect(screen.queryByRole('button', { name: 'Do this later' })).toBeNull();
    expect(screen.getByText(/your 7 days are over/i)).toBeDefined();
  });

  it('stays out of the way during the 7 days until asked', () => {
    const { unmount } = render(prompt({ locked: false, canDefer: false, dueDay: '2 Jan' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/confirm your email and number by 2 Jan/i)).toBeDefined();
    press('Add now');
    press('Close');
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    view = '/dashboard?contact=1';
    render(prompt({ locked: false, canDefer: false, dueDay: '2 Jan' }));
    expect(screen.getByRole('dialog')).toBeDefined();
  });
});
