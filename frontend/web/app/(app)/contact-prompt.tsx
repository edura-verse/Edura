'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { messageFor, signOut } from '../../lib/client';
import { digits, liveCode, RESEND_WAIT_S, rememberCode, waitText } from '../../lib/email-code';
import { Arrow, MarginNote } from '../register-bits';
import { useView } from '../url-mask';

const MESSAGES: Record<string, string> = {
  AUTH_EMAIL_CODE_INCORRECT:
    'That code is wrong or has expired. Check the email or send a new code.',
  EMAIL_NOT_SENT: 'The email could not be sent. Try again in a few minutes.',
  EMAIL_NOT_CONFIGURED: 'Email is not set up yet. Ask your organization for help.',
  AUTH_PHONE_CODE_INCORRECT:
    'That code is wrong or has expired. Check WhatsApp or send a new code.',
  WHATSAPP_NOT_SENT: 'The WhatsApp message could not be sent. Try again in a few minutes.',
  WHATSAPP_NOT_CONFIGURED: 'WhatsApp codes are not set up. Ask your organization for help.',
  WHATSAPP_NUMBER_NOT_FOUND: 'That number is not on WhatsApp. Check the number.',
  AUTH_CONTACT_LOCKED: 'Your school added this. Ask the Super Admin to change it.',
};

export type Field = 'email' | 'phone';

/** GET /auth/contact. */
export interface ContactState {
  email: { value: string | null; locked: boolean; verified: boolean };
  /** `value` as +923001234567. */
  phone: { value: string | null; locked: boolean; verified: boolean };
  /** The server can send codes on WhatsApp, so the number is confirmed too. */
  whatsappCodes: boolean;
  /** What the person has asked the Super Admin for and is still waiting on. */
  requested: { email: string | null; phone: string | null };
}

type Stage = 'enter' | 'email-code' | 'phone-code' | { ask: Field };

/** +923001234567 reads as +92 300 1234567; anything else is shown as typed. */
const shownNumber = (n: string) => {
  const m = /^\+?92(\d{3})(\d{7})$/.exec(n);
  return m ? `+92 ${m[1]} ${m[2]}` : n;
};

const word = (f: Field) => (f === 'email' ? 'email' : 'number');

/**
 * The first sign-in step of everyone but the Super Admin (spec 2026-12-15 §2.3, changed
 * 2026-12-26): a pop-up over the portal confirms the email with a code, then the number with a code
 * on WhatsApp. A value the school typed cannot be edited here; the person asks the Super Admin to
 * change it. Without a WhatsApp sender only the email is checked and the number is just saved.
 * While `locked` the pop-up cannot be closed; after "Do this later" it opens from the reminder band.
 * Figma "edura" page 06, O24–O33.
 */
export function ContactPrompt({
  userId,
  contact,
  locked,
  canDefer,
  dueDay,
}: {
  userId: string;
  contact: ContactState;
  /** The portal stays shut until this is done. */
  locked: boolean;
  /** "Do this later" is still on offer. */
  canDefer: boolean;
  /** Put off: the day it must be done by, already formatted. */
  dueDay: string | null;
}) {
  const router = useRouter();
  const view = useView();
  const key = `verify:${userId}`;
  const dialog = useRef<HTMLDialogElement>(null);
  const done = useRef(false);
  const [stage, setStage] = useState<Stage>('enter');
  const [email, setEmail] = useState(contact.email.value ?? '');
  const [phone, setPhone] = useState(contact.phone.value ? shownNumber(contact.phone.value) : '');
  const [code, setCode] = useState('');
  const [wanted, setWanted] = useState('');
  const [emailDone, setEmailDone] = useState(false);
  /** Both values needed a code, so the two are numbered. */
  const [two, setTwo] = useState(false);
  const [asked, setAsked] = useState(contact.requested);
  const [resendIn, setResendIn] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const needEmail = !contact.email.verified && !emailDone;
  const needPhone = contact.whatsappCodes && !contact.phone.verified;
  // The school's value is what gets the code, whatever was typed before it was locked.
  const emailValue = () =>
    (contact.email.locked ? (contact.email.value ?? '') : email).trim().toLowerCase();
  const phoneValue = () => (contact.phone.locked ? (contact.phone.value ?? '') : phone).trim();

  const open = useCallback(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const wantsOpen = new URLSearchParams(view.split('?')[1]).has('contact');
  useEffect(() => {
    if (locked || wantsOpen) open();
  }, [locked, wantsOpen, open]);

  // A reload or a new visit to the tab: return to the code box while the code still works.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, with what the page was drawn with
  useEffect(() => {
    const was = liveCode(key);
    if (!was) return;
    const onPhone = was.channel === 'whatsapp';
    // Skip a code for something the school has since changed, or that is already confirmed.
    if (contact.email.locked && was.email !== contact.email.value) return;
    if (onPhone ? contact.phone.verified : contact.email.verified) return;
    setEmail(was.email);
    if (was.phone) setPhone(was.phone);
    setTwo(Boolean(was.two));
    setStage(onPhone ? 'phone-code' : 'email-code');
    setResendIn(Math.max(0, RESEND_WAIT_S - Math.floor((Date.now() - was.at) / 1000)));
  }, [key]);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  /** The server's answer, or null after showing what went wrong. */
  async function post(path: string, body?: object): Promise<{ phone?: string } | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/auth/${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        ...(body
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      });
      if (res.ok) return (await res.json().catch(() => ({}))) as { phone?: string };
      const b = (await res.json().catch(() => ({}))) as { code?: string };
      if (b.code === 'RATE_LIMITED') {
        const wait = Number(res.headers.get('retry-after')) || RESEND_WAIT_S;
        setError(
          path.endsWith('send')
            ? `Too many codes for now. You can ask for another in ${waitText(wait)}.`
            : `Too many tries. Try again in ${waitText(wait)}.`,
        );
      } else if (b.code === 'VALIDATION_FAILED')
        setError('Check the number and the email address (and that the code has 6 digits).');
      else setError(MESSAGES[b.code ?? ''] ?? 'Something went wrong. Please try again.');
    } catch {
      setError(messageFor('NETWORK'));
    } finally {
      setBusy(false);
    }
    return null;
  }

  /** A number typed where nothing can check it: saved along with the email. */
  const unchecked = () =>
    !contact.whatsappCodes && !contact.phone.locked && phone.trim() ? { phone: phone.trim() } : {};

  async function sendCode(to: Field, isTwo: boolean, again = false) {
    const body = to === 'email' ? { email: emailValue(), ...unchecked() } : { phone: phoneValue() };
    const res = await post(`contact-${to}/send`, body);
    if (!res) return false;
    if (again) setNotice('A new code is on its way. Only the newest code works.');
    // The server answers with the number as it will store it (0300… becomes 92300…).
    const number = res.phone ?? phoneValue();
    if (res.phone) setPhone(res.phone);
    rememberCode(key, {
      email: emailValue(),
      phone: number,
      at: Date.now(),
      ...(to === 'phone' ? { channel: 'whatsapp' } : {}),
      ...(isTwo ? { two: true } : {}),
    });
    setTwo(isTwo);
    setCode('');
    setStage(to === 'email' ? 'email-code' : 'phone-code');
    setResendIn(RESEND_WAIT_S);
    return true;
  }

  /**
   * The dialog is finished with: close it and load the portal afresh. A full page load, so the server
   * can take the person to their organization's own address (proxy.ts).
   */
  function leave() {
    done.current = true;
    dialog.current?.close();
    window.location.assign('/dashboard');
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (typeof stage === 'object') {
      const field = stage.ask;
      const value = wanted.trim();
      if (await post('contact-change', { field, value })) {
        setAsked((was) => ({ ...was, [field]: value }));
        setStage('enter');
      }
      return;
    }
    if (stage === 'enter') {
      await sendCode(needEmail ? 'email' : 'phone', needEmail && needPhone);
      return;
    }
    if (stage === 'email-code') {
      const body = { email: emailValue(), code, ...unchecked() };
      if (!(await post('contact-email/confirm', body))) return;
      rememberCode(key, null);
      setEmailDone(true);
      if (!needPhone) return leave();
      // Straight on to the number; if that code cannot go, the first screen says why.
      if (!(await sendCode('phone', two))) {
        setStage('enter');
        setCode('');
      }
      return;
    }
    if (await post('contact-phone/confirm', { phone: phoneValue(), code })) {
      rememberCode(key, null);
      // The email was confirmed first, unless the person came here from a reload of an old tab.
      if (needEmail) {
        setStage('enter');
        router.refresh();
        return;
      }
      leave();
    }
  }

  async function later() {
    if (await post('contact-email/later')) leave();
  }

  /** Another screen of the pop-up, keeping what was typed. */
  function go(next: Stage) {
    rememberCode(key, null);
    setStage(next);
    setCode('');
    setError(null);
    setNotice(null);
  }

  const ask = (f: Field) => {
    setWanted(asked[f] ?? '');
    go({ ask: f });
  };

  const onCode = stage === 'email-code' || stage === 'phone-code';
  const asking = typeof stage === 'object' ? stage.ask : null;
  const current: Field = stage === 'phone-code' ? 'phone' : 'email';
  const lockedFields = (['email', 'phone'] as const).filter(
    (f) => contact[f].locked && (f === 'email' ? needEmail : needPhone),
  );
  const what =
    needEmail && needPhone ? 'email and number' : needEmail ? 'email' : 'WhatsApp number';

  const kicker = asking
    ? 'Change request'
    : onCode
      ? two
        ? `Code ${stage === 'email-code' ? 1 : 2} of 2`
        : 'One more step'
      : 'Before you continue';
  const title = asking
    ? `Ask to change your ${word(asking)}.`
    : onCode
      ? stage === 'email-code'
        ? 'Check your email.'
        : 'Check WhatsApp.'
      : needEmail && needPhone
        ? 'Confirm your email and number.'
        : !contact.whatsappCodes
          ? 'Add your email and number.'
          : `Confirm your ${needEmail ? 'email' : 'number'}.`;
  const plan = !contact.whatsappCodes
    ? 'We send a 6-digit code to your email. Your number is saved for your school.'
    : needEmail && needPhone
      ? 'We send one code to your email, then one to your number on WhatsApp.'
      : needEmail
        ? 'We send a 6-digit code to your email.'
        : 'We send a 6-digit code to your number on WhatsApp.';

  return (
    <>
      {!locked && dueDay && (
        <div className="trial-band">
          <span>
            Confirm your {what} by {dueDay} to keep using your portal.
          </span>
          <button type="button" className="btn" onClick={open}>
            Add now
          </button>
        </div>
      )}
      <dialog
        ref={dialog}
        className="modal contact-prompt"
        aria-labelledby="contact-prompt-title"
        onCancel={(e) => locked && e.preventDefault()}
        // A browser may still close it on a second Escape: put it back.
        onClose={() => locked && !done.current && open()}
      >
        <p className="contact-kicker">{kicker}</p>
        <h2 id="contact-prompt-title">{title}</h2>
        <p className="contact-lead">
          {asking ? (
            `The Super Admin of your organization gets this. You confirm the new ${word(asking)} with a code once they approve it.`
          ) : stage === 'email-code' ? (
            <>
              We sent it to <b>{emailValue()}</b>. It works for 10 minutes. No email? Check spam.
            </>
          ) : stage === 'phone-code' ? (
            <>
              {two ? 'Your email is confirmed. We sent a second code' : 'We sent a code'} on
              WhatsApp to <b>{shownNumber(phoneValue())}</b>. It works for 10 minutes.
            </>
          ) : locked && !canDefer ? (
            `Your 7 days are over. Confirm your ${what} to open your portal again.`
          ) : lockedFields.length ? (
            `Your school added ${lockedFields.length > 1 ? 'these' : `your ${word(lockedFields[0] as Field)}`}. ${plan}`
          ) : (
            plan
          )}
        </p>
        {stage === 'enter' &&
          (['email', 'phone'] as const).map(
            (f) =>
              asked[f] && (
                <p key={f} className="contact-waiting" role="status">
                  Asked to change your {word(f)} to <b>{asked[f]}</b>. Waiting for the Super Admin.
                </p>
              ),
          )}
        <form method="post" onSubmit={submit} className="form">
          {asking ? (
            <label key={`ask-${asking}`}>
              Correct {word(asking)}
              <input
                type={asking === 'email' ? 'email' : 'tel'}
                value={wanted}
                onChange={(e) => setWanted(e.target.value)}
                required
              />
            </label>
          ) : onCode ? (
            <label key={stage}>
              6-digit code
              <input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                value={code}
                onChange={(e) => setCode(digits(e.target.value))}
                required
              />
              <span className="hint">You can paste it with spaces.</span>
            </label>
          ) : (
            <>
              {needEmail && (
                <label key="email">
                  {contact.email.locked ? 'Email · added by your school' : 'Email'}
                  <input
                    type="email"
                    autoComplete="email"
                    value={contact.email.locked ? (contact.email.value ?? '') : email}
                    onChange={(e) => setEmail(e.target.value)}
                    readOnly={contact.email.locked}
                    required
                  />
                  {contact.email.locked && (
                    <span className="hint">Wrong? Ask the Super Admin to change it.</span>
                  )}
                </label>
              )}
              {(needPhone || !contact.whatsappCodes) && (
                <label key="phone">
                  {contact.whatsappCodes ? 'WhatsApp number' : 'Phone number'}
                  {contact.phone.locked && ' · added by your school'}
                  <input
                    type="tel"
                    autoComplete="tel"
                    value={contact.phone.locked ? shownNumber(contact.phone.value ?? '') : phone}
                    onChange={(e) => setPhone(e.target.value)}
                    readOnly={contact.phone.locked}
                    required={!contact.phone.locked}
                  />
                  <span className="hint">
                    {contact.phone.locked
                      ? 'Wrong? Ask the Super Admin to change it.'
                      : 'A Pakistani number can start with 03 or +92.'}
                  </span>
                </label>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          <div className="contact-actions">
            <button type="submit" className="btn" disabled={busy}>
              {asking ? 'Send request' : onCode ? 'Confirm and continue' : 'Send code'}
              <Arrow />
            </button>
            {asking ? (
              <button type="button" className="contact-later" onClick={() => go('enter')}>
                Back
              </button>
            ) : !locked ? (
              <button
                type="button"
                className="contact-later"
                onClick={() => dialog.current?.close()}
              >
                Close
              </button>
            ) : (
              canDefer && (
                <button type="button" className="contact-later" disabled={busy} onClick={later}>
                  Do this later
                </button>
              )
            )}
          </div>
        </form>
        {locked && canDefer && stage === 'enter' && (
          <MarginNote>you can put this off once, for 7 days</MarginNote>
        )}
        <p className="contact-foot">
          {onCode && (
            <>
              <button
                type="button"
                disabled={busy || resendIn > 0}
                onClick={() => sendCode(current, two, true)}
              >
                {resendIn > 0 ? `Send a new code (${resendIn}s)` : 'Send a new code'}
              </button>
              {contact[current].locked ? (
                <button type="button" onClick={() => ask(current)}>
                  Ask to change the {word(current)}
                </button>
              ) : (
                <button type="button" onClick={() => go('enter')}>
                  Change the {word(current)}
                </button>
              )}
            </>
          )}
          {stage === 'enter' &&
            lockedFields.map((f) => (
              <button key={f} type="button" onClick={() => ask(f)}>
                Ask to change the {word(f)}
              </button>
            ))}
          {locked && (
            <button type="button" onClick={() => signOut()}>
              Sign out
            </button>
          )}
        </p>
      </dialog>
    </>
  );
}
