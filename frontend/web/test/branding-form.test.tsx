import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandingForm } from '../app/(app)/admin/settings/branding/branding-form';

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const base = {
  firstRun: true,
  manage: true,
  code: 'zenithofficial',
  legalName: 'Zenith Official Pvt Ltd',
  savedName: '',
  savedColor: null,
  hasLogo: false,
  version: 0,
  address: 'http://zenithofficial.localhost:3000',
};

const assign = vi.fn();
let calls: { url: string; method: string; body: unknown }[] = [];
beforeEach(() => {
  calls = [];
  router.refresh.mockReset();
  router.replace.mockReset();
  assign.mockReset();
  // Already on the organization's address, so a later save has nowhere to move to.
  vi.stubGlobal('location', { host: 'zenithofficial.localhost:3000', assign });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', body: init.body });
      return new Response(null, { status: 204 });
    }),
  );
});

describe('Branding tab', () => {
  it('starts from the registered name and shows the organization address', () => {
    render(<BrandingForm {...base} />);
    expect(screen.getByLabelText('Name everyone sees')).toHaveProperty(
      'value',
      'Zenith Official Pvt Ltd',
    );
    expect(screen.getByText('zenithofficial')).toBeTruthy();
    expect(screen.getByText('.localhost:3000')).toBeTruthy();
    expect(screen.getByText(/Two-step sign-in is on/)).toBeTruthy();
  });

  it('shows the name and colour in the preview as they are typed', () => {
    const { container } = render(<BrandingForm {...base} />);
    fireEvent.change(screen.getByLabelText('Name everyone sees'), {
      target: { value: 'Zenith Official' },
    });
    fireEvent.click(screen.getByLabelText('Colour #234690'));
    const card = container.querySelector('.brand-card') as HTMLElement;
    expect(card.textContent).toContain('Zenith Official');
    expect((card.querySelector('.brand-band') as HTMLElement).style.background).toBe(
      'rgb(35, 70, 144)',
    );
    expect(container.querySelector('.brand-bar')?.textContent).toContain('Zenith Official');
    // a typed colour is used too, and a half-typed one is not
    fireEvent.change(screen.getByLabelText('Colour as #rrggbb'), { target: { value: '#aa3366' } });
    expect((card.querySelector('.brand-band') as HTMLElement).style.background).toBe(
      'rgb(170, 51, 102)',
    );
    fireEvent.change(screen.getByLabelText('Colour as #rrggbb'), { target: { value: '#aa33' } });
    expect((card.querySelector('.brand-band') as HTMLElement).style.background).toBe(
      'rgb(170, 51, 102)',
    );
  });

  it('saves the name and colour, refreshes at once and takes a new owner to the dashboard', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BrandingForm {...base} />);
    fireEvent.change(screen.getByLabelText('Name everyone sees'), {
      target: { value: 'Zenith Official' },
    });
    fireEvent.click(screen.getByLabelText('Colour #234690'));
    fireEvent.click(screen.getByRole('button', { name: 'Save and open my portal' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(calls).toEqual([
      {
        url: '/api/settings/branding',
        method: 'PUT',
        body: JSON.stringify({ displayName: 'Zenith Official', brandColor: '#234690' }),
      },
    ]);
    expect(screen.getByText(/Opening your portal/)).toBeTruthy();
    vi.advanceTimersByTime(1000);
    expect(assign).toHaveBeenCalledWith('/dashboard');
    vi.useRealTimers();
  });

  it('sends a chosen logo before the name and colour, and stays on the page after a later save', async () => {
    const { container } = render(<BrandingForm {...base} firstRun={false} savedName="Zenith" />);
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type=file]') as HTMLInputElement, {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save branding' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'PUT /api/settings/logo',
      'PUT /api/settings/branding',
    ]);
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByText(/the card at the top of the menu now shows it/)).toBeTruthy();
  });

  it('loads the page again after a save made on the main address, so the server can move them', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal('location', { host: 'localhost:3000', assign });
    render(<BrandingForm {...base} firstRun={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save branding' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    vi.advanceTimersByTime(1000);
    expect(assign).toHaveBeenCalledWith('/admin/settings/branding');
    vi.useRealTimers();
  });

  it('previews a chosen logo as a data: address, which the page security policy allows', async () => {
    const { container } = render(<BrandingForm {...base} />);
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type=file]') as HTMLInputElement, {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(
        [...container.querySelectorAll('img')].some((i) =>
          i.getAttribute('src')?.startsWith('data:image/png'),
        ),
      ).toBe(true),
    );
    expect(
      [...container.querySelectorAll('img')].some((i) =>
        i.getAttribute('src')?.startsWith('blob:'),
      ),
    ).toBe(false);
  });

  it('does not save the name and colour when the logo is refused, and says why', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({ url, method: init.method ?? 'GET', body: init.body });
        return new Response(JSON.stringify({ code: 'UNSUPPORTED_MEDIA_TYPE' }), { status: 415 });
      }),
    );
    const { container } = render(<BrandingForm {...base} />);
    const file = new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type=file]') as HTMLInputElement, {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and open my portal' }));
    await screen.findByText('Use a PNG or JPEG image.');
    expect(calls.map((c) => c.url)).toEqual(['/api/settings/logo']);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('refuses a logo that is not a PNG or JPEG, or too large, before sending anything', () => {
    const { container } = render(<BrandingForm {...base} />);
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.gif', { type: 'image/gif' })] },
    });
    expect(screen.getByText('Use a PNG or JPEG image.')).toBeTruthy();
    const big = new File([new Uint8Array(500 * 1024 + 1)], 'big.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [big] } });
    expect(screen.getByText('The logo must be 500 KB or smaller.')).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('shows only the facts to someone who cannot change them', () => {
    render(<BrandingForm {...base} firstRun={false} manage={false} savedName="Zenith" />);
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.getByText(/You can see the branding but not change it/)).toBeTruthy();
    expect(screen.getByLabelText('Name everyone sees')).toHaveProperty('disabled', true);
  });

  it('explains the address when school addresses are off', () => {
    render(<BrandingForm {...base} address={null} />);
    expect(screen.getByText(/switches on when/)).toBeTruthy();
    expect(screen.queryByText('Copy')).toBeNull();
  });
});
