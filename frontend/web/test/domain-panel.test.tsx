import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainPanel, type DomainView } from '../app/(app)/admin/settings/branding/domain-panel';

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const none: DomainView = {
  enabled: true,
  label: 'edura',
  domain: null,
  state: 'none',
  address: null,
  verifiedAt: null,
  records: [],
};
const records: DomainView['records'] = [
  {
    type: 'TXT',
    name: '_edura-challenge.zenithofficial.com',
    value: 'edura-domain-verification=9f3a7c41b2e85d06',
  },
  { type: 'CNAME', name: 'edura.zenithofficial.com', value: 'edura.com' },
];
const pending: DomainView = { ...none, domain: 'zenithofficial.com', state: 'pending', records };
const connected: DomainView = {
  ...pending,
  state: 'connected',
  address: 'https://edura.zenithofficial.com',
  verifiedAt: '2026-12-24T10:00:00.000Z',
};

let calls: { url: string; method: string; body: unknown }[] = [];
let reply: (call: { url: string; method: string }) => Response;
beforeEach(() => {
  calls = [];
  router.refresh.mockReset();
  reply = () => new Response(null, { status: 204 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const call = { url, method: init.method ?? 'GET', body: init.body };
      calls.push(call);
      return reply(call);
    }),
  );
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
});

const props = { manage: true, edura: 'https://zenithofficial.edura.com' };

describe('Your own domain', () => {
  it('asks for a domain when none is connected, and shows the two records after connecting', async () => {
    reply = () => Response.json(pending);
    render(<DomainPanel initial={none} {...props} />);
    expect(screen.getByRole('heading', { name: 'Use your own domain' })).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Connect domain' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true); // nothing typed yet
    fireEvent.change(screen.getByLabelText('Your domain'), {
      target: { value: ' zenithofficial.com ' },
    });
    fireEvent.click(button);
    await screen.findByText('Waiting for DNS');
    expect(screen.getByRole('heading', { name: 'Your own domain' })).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: '/api/settings/domain', method: 'PUT' });
    expect(JSON.parse(String(calls[0]?.body))).toEqual({ domain: 'zenithofficial.com' });
    expect(screen.getByText('_edura-challenge.zenithofficial.com')).toBeTruthy();
    expect(screen.getByText('edura-domain-verification=9f3a7c41b2e85d06')).toBeTruthy();
    expect(screen.getByText('edura.com')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check now' })).toBeTruthy();
  });

  it('says why a domain was refused', async () => {
    reply = () => Response.json({ code: 'DOMAIN_TAKEN' }, { status: 409 });
    render(<DomainPanel initial={none} {...props} />);
    fireEvent.change(screen.getByLabelText('Your domain'), { target: { value: 'taken.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect domain' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/already connected/);
    expect(screen.queryByText('Waiting for DNS')).toBeNull();
  });

  it('checks the records: stays waiting when they are missing, and says to try later', async () => {
    reply = () =>
      Response.json({
        status: pending,
        check: { verified: false, reason: 'txt_missing', routing: null },
      });
    render(<DomainPanel initial={pending} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ url: '/api/settings/domain/verify', method: 'POST' });
    await screen.findByRole('button', { name: 'Check now' });
    expect(screen.getByText('Waiting for DNS')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/check again later/);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('tells the owner when the lookup itself failed', async () => {
    reply = () =>
      Response.json({
        status: pending,
        check: { verified: false, reason: 'dns_error', routing: null },
      });
    render(<DomainPanel initial={pending} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/could not look/));
  });

  it('turns to Connected and redraws the page once the proof record is found', async () => {
    reply = () =>
      Response.json({ status: connected, check: { verified: true, reason: 'ok', routing: true } });
    render(<DomainPanel initial={pending} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    await screen.findByText('Connected');
    expect(screen.getByText('edura.zenithofficial.com')).toBeTruthy();
    expect(
      screen.getByText(/Your Edura address, zenithofficial\.edura\.com, keeps working too/),
    ).toBeTruthy();
    expect(screen.queryByText(/does not point at Edura yet/)).toBeNull();
    expect(router.refresh).toHaveBeenCalled();
  });

  it('warns when the domain is proven but the address does not point at Edura yet', async () => {
    reply = () =>
      Response.json({ status: connected, check: { verified: true, reason: 'ok', routing: false } });
    render(<DomainPanel initial={pending} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect((await screen.findByText(/does not point at Edura yet/)).textContent).toMatch(
      /CNAME record named edura\.zenithofficial\.com with the value edura\.com/,
    );
  });

  it('removes a domain after asking, and goes back to asking for one', async () => {
    reply = () => Response.json(none);
    render(<DomainPanel initial={connected} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove domain' }));
    await screen.findByLabelText('Your domain');
    expect(calls[0]).toMatchObject({ url: '/api/settings/domain', method: 'DELETE' });
    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining('edura.zenithofficial.com'),
    );
    expect(router.refresh).toHaveBeenCalled();
  });

  it('removes nothing when the owner says no', () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    render(<DomainPanel initial={pending} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove domain' }));
    expect(calls).toHaveLength(0);
  });

  it('copies a record value', async () => {
    render(<DomainPanel initial={pending} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy the TXT value' }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        'edura-domain-verification=9f3a7c41b2e85d06',
      ),
    );
  });

  it('is read-only for someone who cannot manage settings', () => {
    render(<DomainPanel initial={pending} manage={false} edura={null} />);
    expect(screen.getByText('Waiting for DNS')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove domain' })).toBeNull();
    render(<DomainPanel initial={none} manage={false} edura={null} />);
    expect(screen.queryByRole('button', { name: 'Connect domain' })).toBeNull();
  });

  it('explains that own domains are not switched on yet', () => {
    render(<DomainPanel initial={{ ...none, enabled: false }} {...props} />);
    expect(screen.getByText(/not switched on for this Edura yet/)).toBeTruthy();
    expect(screen.queryByLabelText('Your domain')).toBeNull();
  });
});
