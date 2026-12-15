import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StepUpDialog } from '../app/(app)/step-up-dialog';
import { download, send, setStepUpAsker } from '../lib/client';

const NEEDS = { code: 'AUTH_STEP_UP_REQUIRED' };
const reply = (status: number, body: unknown = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });
/** Answers each call in turn; a function answers by path. */
const stub = (...answers: Response[]) => {
  const f = vi.fn(async () => answers.shift() ?? reply(200));
  vi.stubGlobal('fetch', f);
  return f;
};

afterEach(() => {
  setStepUpAsker(null);
  vi.unstubAllGlobals();
});

describe('send and a password check', () => {
  it('asks, then sends the write once more and returns that answer', async () => {
    const f = stub(reply(403, NEEDS), reply(200, { id: 'x' }));
    const ask = vi.fn(async () => true);
    setStepUpAsker(ask);
    expect(await send('POST', '/roles', { name: 'A' })).toEqual({ ok: true, data: { id: 'x' } });
    expect(ask).toHaveBeenCalledOnce();
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[1]).toEqual(f.mock.calls[0]);
  });

  it('returns the first answer when the person cancels', async () => {
    const f = stub(reply(403, NEEDS));
    setStepUpAsker(async () => false);
    expect(await send('POST', '/roles', {})).toEqual({ ok: false, data: NEEDS });
    expect(f).toHaveBeenCalledOnce();
  });

  it('returns the 403 as before when no pop-up is mounted', async () => {
    stub(reply(403, NEEDS));
    expect(await send('DELETE', '/roles/1')).toEqual({ ok: false, data: NEEDS });
  });

  it('shows one pop-up for writes that need it together, then retries both', async () => {
    const f = stub(reply(403, NEEDS), reply(403, NEEDS), reply(200), reply(200));
    const ask = vi.fn(async () => true);
    setStepUpAsker(ask);
    const both = await Promise.all([send('POST', '/a'), send('POST', '/b')]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(ask).toHaveBeenCalledOnce();
    expect(f).toHaveBeenCalledTimes(4);
  });
});

describe('download and a password check', () => {
  it('asks, fetches the file again and saves it under the name the server gives', async () => {
    const file = new Response('a,b', {
      status: 200,
      headers: { 'content-disposition': 'attachment; filename="ledger.csv"' },
    });
    const f = stub(reply(403, NEEDS), file);
    setStepUpAsker(async () => true);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    let saved = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved = this.download;
    });
    expect(await download('/finance/ledger/export', 'fallback.csv')).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
    expect(saved).toBe('ledger.csv');
    click.mockRestore();
  });

  it('saves nothing and says why when the person cancels', async () => {
    stub(reply(403, NEEDS));
    setStepUpAsker(async () => false);
    expect(await download('/student-tools/export/staff.xlsx', 'staff.xlsx')).toMatch(/password/i);
  });
});

describe('the pop-up', () => {
  beforeEach(() => {
    // jsdom has no modal dialogs: open and close by hand, and fire the same close event.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });

  it('stays open on a wrong password, then confirms and lets the write through', async () => {
    const f = stub(
      reply(403, NEEDS),
      reply(400, { code: 'AUTH_STEP_UP_FAILED' }),
      reply(204),
      reply(200, { ok: 1 }),
    );
    render(<StepUpDialog />);
    const sent = send('POST', '/roles', { name: 'A' });
    const password = await screen.findByLabelText('Your password');
    expect(document.activeElement).toBe(password);
    await userEvent.type(password, 'wrong{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That password or code is not right.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('Your password'));
    await userEvent.type(screen.getByLabelText('Your password'), 'right');
    await userEvent.type(screen.getByLabelText(/Authenticator code/), '123456{Enter}');
    expect(await sent).toEqual({ ok: true, data: { ok: 1 } });
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls[1]?.[0]).toBe('/api/auth/step-up');
    expect(JSON.parse(String(calls[1]?.[1].body))).toEqual({ password: 'wrong' });
    expect(JSON.parse(String(calls[2]?.[1].body))).toEqual({ password: 'right', code: '123456' });
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(false));
  });

  it('closing it returns the original refusal and sends nothing more', async () => {
    const f = stub(reply(403, NEEDS));
    render(<StepUpDialog />);
    const sent = send('POST', '/roles', {});
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(await sent).toEqual({ ok: false, data: NEEDS });
    expect(f).toHaveBeenCalledOnce();
  });
});
