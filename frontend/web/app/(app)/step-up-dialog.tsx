'use client';

import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { messageFor, send, setStepUpAsker } from '../../lib/client';
import { hintProps } from '../../lib/hints';
import { Icon } from '../icons';
import { PasswordInput } from '../password-input';

/**
 * Asks for the password again before a risky action. Mounted once in the signed-in layout: `send`
 * (lib/client.ts) opens it when the server answers AUTH_STEP_UP_REQUIRED and, once the password is
 * confirmed, sends the write again. Closing it (Escape or the close button) leaves the write unsent.
 */
export function StepUpDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const settle = useRef<((ok: boolean) => void) | null>(null);
  const [round, setRound] = useState(0); // a new form each time: no old password left in the boxes
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    setStepUpAsker(
      () =>
        new Promise<boolean>((resolve) => {
          settle.current = resolve;
          setError(null);
          dialog.current?.showModal();
          (form.current?.elements.namedItem('password') as HTMLInputElement | null)?.focus();
        }),
    );
    return () => {
      setStepUpAsker(null);
      settle.current?.(false);
    };
  }, []);

  const done = (ok: boolean) => {
    settle.current?.(ok);
    settle.current = null;
    setRound((r) => r + 1);
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get('code') ?? '').trim();
    setBusy(true);
    setError(null);
    const res = await send('POST', '/auth/step-up', {
      password: String(f.get('password') ?? ''),
      ...(code && { code }),
    });
    setBusy(false);
    if (res.ok) {
      done(true);
      dialog.current?.close();
    } else setError(messageFor(res.data.code));
  }

  return (
    <dialog
      ref={dialog}
      className="modal wide-modal"
      aria-labelledby={id}
      onClose={() => done(false)}
    >
      <div className="modal-head">
        <h2 id={id}>Confirm your password</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close"
          {...hintProps('common.close')}
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </div>
      <form key={round} ref={form} onSubmit={submit} className="form card card-body">
        <p>For your security, enter your password to do this.</p>
        <label>
          Your password
          <PasswordInput name="password" autoComplete="current-password" required />
        </label>
        <label>
          Authenticator code
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="123456"
          />
          <span className="hint">Only needed if you use an authenticator app.</span>
        </label>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Confirming…' : 'Confirm'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
