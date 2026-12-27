import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { LoginForm } from '../app/login/login-form';

const school = { code: 'beacon', name: 'Beacon School' };
const answer = (status: number, body: unknown = {}) => {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', f);
  return f;
};
const sent = (f: ReturnType<typeof answer>) =>
  JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));

afterEach(() => vi.unstubAllGlobals());

describe('sign-in on a school address', () => {
  it('students give no school code: the address names the school', async () => {
    const f = answer(200);
    render(<LoginForm door="student" school={school} />);
    expect(screen.queryByLabelText('School code')).toBeNull();
    await userEvent.type(screen.getByLabelText('Username'), 'ali');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(sent(f)).toMatchObject({ school: 'beacon', username: 'ali', password: 'x' });
  });

  it('email doors sign in to this school only', async () => {
    const f = answer(200);
    render(<LoginForm door="teacher" school={school} />);
    await userEvent.type(screen.getByLabelText(/email or username/i), 't@x.pk');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(sent(f)).toMatchObject({ email: 't@x.pk', institutionSlug: 'beacon' });
  });

  it('someone from another school is told so', async () => {
    answer(403, { code: 'TENANT_NOT_A_MEMBER' });
    render(<LoginForm door="teacher" school={school} />);
    await userEvent.type(screen.getByLabelText(/email or username/i), 't@x.pk');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /^This account is not part of Beacon School\./,
    );
  });

  it('points to the main address it was given, not to this address minus a word', async () => {
    answer(403, { code: 'TENANT_NOT_A_MEMBER' });
    // jsdom's address is localhost: dropping its first word would give something else entirely
    render(<LoginForm door="teacher" school={school} main="edura.com" />);
    await userEvent.type(screen.getByLabelText(/email or username/i), 't@x.pk');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This account is not part of Beacon School. Sign in at edura.com instead.',
    );
  });

  it('says "the main Edura address" when it was not told one', async () => {
    answer(403, { code: 'TENANT_NOT_A_MEMBER' });
    render(<LoginForm door="teacher" school={school} />);
    await userEvent.type(screen.getByLabelText(/email or username/i), 't@x.pk');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /the main Edura address instead/,
    );
  });

  it('staff without an email sign in with their username', async () => {
    const f = answer(200);
    render(<LoginForm door="teacher" />);
    expect(screen.queryByLabelText(/organization code/i)).toBeNull();
    await userEvent.type(screen.getByLabelText(/email or username/i), 'tariq.ahmed');
    await userEvent.type(screen.getByLabelText(/organization code/i), 'beacon');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(sent(f)).toMatchObject({ school: 'beacon', username: 'tariq.ahmed' });
    expect(sent(f).email).toBeUndefined();
  });
});
