'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { fieldProblems, messageFor } from '../../../lib/client';
import s from '../../(app)/admissions/admissions.module.css';
import { childDobRange } from '../../(app)/admissions/ui';
import { DateInput } from '../../date-input';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        o: { sitekey: string; callback: (t: string) => void; 'expired-callback': () => void },
      ) => string;
    };
  }
}

const OWN = {
  ADMISSIONS_BOT_CHECK_FAILED: 'The security check did not pass. Please try again.',
  RATE_LIMITED: 'You have sent several enquiries recently. Please wait a little and try again.',
  RESOURCE_NOT_FOUND: 'This enquiry form is not open right now.',
};

export function EnquireForm({
  code,
  campuses,
  turnstileSiteKey,
}: {
  code: string;
  campuses: { id: string; name: string }[];
  turnstileSiteKey: string | null;
}) {
  // One key per page load: pressing the button twice, or retrying after a dropped connection, sends one enquiry.
  const key = useRef(crypto.randomUUID());
  const widget = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ref, setRef] = useState<string | null>(null);

  useEffect(() => {
    if (!turnstileSiteKey || !widget.current) return;
    const el = widget.current;
    const draw = () =>
      window.turnstile?.render(el, {
        sitekey: turnstileSiteKey,
        callback: setToken,
        'expired-callback': () => setToken(''),
      });
    if (window.turnstile) {
      draw();
      return;
    }
    const sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    sc.async = true;
    sc.onload = draw;
    document.head.appendChild(sc);
  }, [turnstileSiteKey]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    const body: Record<string, unknown> = {
      childName: v('childName'),
      guardianName: v('guardianName'),
      guardianPhone: v('guardianPhone'),
      idempotencyKey: key.current,
      website: v('website'),
    };
    for (const k of [
      'dateOfBirth',
      'gender',
      'desiredClass',
      'guardianEmail',
      'message',
      'campusId',
    ])
      if (v(k)) body[k] = v(k);
    if (token) body.turnstileToken = token;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/enquire/${encodeURIComponent(code)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ref?: string;
        code?: string;
        detail?: unknown;
      };
      if (res.ok && data.ref) setRef(data.ref);
      else
        setErr(
          fieldProblems(data, {
            childName: "Child's name",
            guardianName: 'Your name',
            guardianPhone: 'Mobile number',
            guardianEmail: 'Email',
            dateOfBirth: 'Date of birth',
            campusId: 'Campus',
          }) ?? messageFor(data, OWN),
        );
    } catch {
      setErr(messageFor('NETWORK'));
    }
    setBusy(false);
  }

  if (ref)
    return (
      <section className="card card-body stack-sm" role="status">
        <h2>Thank you</h2>
        <p>
          We have your enquiry. Your reference is <strong>{ref}</strong>. The admissions team will
          contact you on the number you gave.
        </p>
      </section>
    );

  return (
    <form className="form card card-body" onSubmit={submit}>
      {/* A hidden field only a script fills in: real visitors never see it. */}
      <div className={s.hp} aria-hidden="true">
        <label>
          Leave this empty
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <label>
        Child's full name
        <input name="childName" required minLength={2} maxLength={100} autoComplete="off" />
      </label>
      <label>
        Date of birth <span className="hint">(optional)</span>
        <DateInput name="dateOfBirth" min={childDobRange().minDate} max={childDobRange().maxDate} />
      </label>
      <label>
        Gender <span className="hint">(optional)</span>
        <select name="gender" defaultValue="">
          <option value="">— not said —</option>
          <option value="female">Girl</option>
          <option value="male">Boy</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label>
        Class wanted <span className="hint">(optional)</span>
        <input name="desiredClass" maxLength={60} placeholder="Grade 3" />
      </label>
      {campuses.length > 1 && (
        <label>
          Campus
          <select name="campusId" required defaultValue="">
            <option value="" disabled>
              Choose a campus
            </option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Your name
        <input name="guardianName" required minLength={2} maxLength={100} autoComplete="name" />
      </label>
      <label>
        Your mobile number
        <input
          name="guardianPhone"
          type="tel"
          required
          placeholder="0300 1234567"
          autoComplete="tel"
        />
      </label>
      <label>
        Your email <span className="hint">(optional)</span>
        <input name="guardianEmail" type="email" maxLength={254} autoComplete="email" />
      </label>
      <label>
        Anything you would like us to know <span className="hint">(optional)</span>
        <textarea name="message" rows={3} maxLength={1000} />
      </label>
      {turnstileSiteKey && <div ref={widget} />}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <div className="row">
        <button
          className="btn"
          type="submit"
          disabled={busy || (Boolean(turnstileSiteKey) && !token)}
        >
          {busy ? 'Sending…' : 'Send enquiry'}
        </button>
      </div>
    </form>
  );
}
