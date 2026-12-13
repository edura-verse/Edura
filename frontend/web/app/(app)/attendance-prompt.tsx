'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { messageFor, send } from '../../lib/client';
import { hintProps } from '../../lib/hints';
import { Icon } from '../icons';
import { currentLocation, FaceCapture, type Pose } from './face-capture';

export interface MyDay {
  status: string | null;
  checkIn: string | null;
  /** The campus checks staff in with face and location (its location is set). */
  faceRequired: boolean;
  enrolled: boolean;
  rescanAllowed: boolean;
}

type Step =
  | { kind: 'start' }
  | { kind: 'enrol' }
  | { kind: 'enrol-capture' }
  | { kind: 'check-in' }
  | { kind: 'capture'; challengeId: string; order: Pose[] }
  | { kind: 'busy'; label: string };

/**
 * The check-in steps inside a dialog: face setup (first time or an allowed re-scan), then the
 * daily check-in with location and three photos in the order the server asks. A school whose
 * campus has no location yet keeps the plain one-tap check-in.
 */
export function CheckInFlow({
  me,
  rescan = false,
  onClose,
}: {
  me: MyDay;
  rescan?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const first: Step =
    rescan || (me.faceRequired && !me.enrolled) ? { kind: 'enrol' } : { kind: 'start' };
  const [step, setStep] = useState<Step>(first);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const location = useRef<Promise<Awaited<ReturnType<typeof currentLocation>>> | null>(null);

  const finish = () => {
    onClose();
    router.refresh();
  };

  const plain = async () => {
    setStep({ kind: 'busy', label: 'Checking in…' });
    const r = await send('POST', '/staff-attendance/check-in');
    if (!r.ok) {
      setError(messageFor(r.data.code));
      return setStep({ kind: 'start' });
    }
    finish();
  };

  const enrol = async (frames: string[]) => {
    setStep({ kind: 'busy', label: 'Saving your face…' });
    const r = await send('POST', '/staff-attendance/face', { consent: true, frames });
    if (!r.ok) {
      setError(messageFor(r.data.code));
      return setStep({ kind: 'enrol' });
    }
    setError(null);
    if (rescan) return finish();
    setStep({ kind: 'check-in' });
  };

  const begin = async () => {
    setError(null);
    setStep({ kind: 'busy', label: 'Getting ready…' });
    // Location is asked for now, while the photos are taken.
    location.current = currentLocation();
    const r = await fetch('/api/staff-attendance/challenge', { credentials: 'same-origin' });
    const c = (await r.json().catch(() => ({}))) as {
      challengeId?: string;
      order?: Pose[];
      code?: string;
    };
    if (!r.ok || !c.challengeId || !c.order) {
      setError(messageFor(c));
      return setStep({ kind: 'check-in' });
    }
    setStep({ kind: 'capture', challengeId: c.challengeId, order: c.order });
  };

  const submit = async (challengeId: string, frames: string[]) => {
    setStep({ kind: 'busy', label: 'Checking your face and location…' });
    const loc = await location.current;
    const r = await send('POST', '/staff-attendance/check-in', {
      challengeId,
      frames,
      location: loc,
    });
    if (!r.ok) {
      setError(messageFor(r.data.code));
      return setStep({ kind: 'check-in' });
    }
    finish();
  };

  const actions = (children: React.ReactNode) => (
    <div className="mfa-prompt-actions">
      <button type="button" className="btn ghost" onClick={onClose} {...hintProps('common.later')}>
        Later
      </button>
      {children}
    </div>
  );

  return (
    <>
      {error && (
        <p role="alert" className="mfa-prompt-how">
          {error}
        </p>
      )}
      {step.kind === 'busy' && <p aria-live="polite">{step.label}</p>}
      {step.kind === 'start' &&
        (me.faceRequired ? (
          <>
            <p>You haven't checked in today. Check in with your face and location.</p>
            {actions(
              <button
                type="button"
                className="btn"
                onClick={() => setStep({ kind: 'check-in' })}
                {...hintProps('attendance.staff.check_in')}
              >
                Check in now
              </button>,
            )}
          </>
        ) : (
          <>
            <p>You haven't checked in today. Check in now so your attendance is recorded.</p>
            {actions(
              <>
                <Link
                  className="btn secondary"
                  href="/people/staff-attendance"
                  onClick={onClose}
                  {...hintProps('attendance.staff.view_mine')}
                >
                  View my attendance
                </Link>
                <button
                  type="button"
                  className="btn"
                  onClick={plain}
                  {...hintProps('attendance.staff.check_in')}
                >
                  Check in now
                </button>
              </>,
            )}
          </>
        ))}
      {step.kind === 'enrol' && (
        <>
          <p>
            {rescan ? 'Re-scan your face. ' : 'Your organization checks staff in with their face. '}
            Edura stores a face template (a list of numbers) and one reference photo, used only to
            check you in. They never leave Edura and are deleted when you leave the organization.
          </p>
          <p>You will take three photos: looking straight, turned a little left, then right.</p>
          <label className="row">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{' '}
            I agree to my face being used for check-in
          </label>
          {actions(
            <button
              type="button"
              className="btn"
              disabled={!consent}
              onClick={() => setStep({ kind: 'enrol-capture' })}
              {...hintProps(rescan ? 'attendance.staff.rescan' : 'attendance.staff.face_setup')}
            >
              {rescan ? 'Re-scan my face' : 'Set up face check-in'}
            </button>,
          )}
        </>
      )}
      {step.kind === 'enrol-capture' && (
        <FaceCapture
          poses={['front', 'left', 'right']}
          onDone={enrol}
          onCancel={() => setStep({ kind: 'enrol' })}
        />
      )}
      {step.kind === 'check-in' && (
        <>
          <p>
            Edura will ask for your location and camera. You will take three photos, turning your
            head as shown. Your location is checked against your campus, and the photo is kept for
            90 days.
          </p>
          {actions(
            <button
              type="button"
              className="btn"
              onClick={begin}
              {...hintProps('attendance.staff.start')}
            >
              Start
            </button>,
          )}
        </>
      )}
      {step.kind === 'capture' && (
        <FaceCapture
          poses={step.order}
          onDone={(frames) => submit(step.challengeId, frames)}
          onCancel={() => setStep({ kind: 'check-in' })}
        />
      )}
    </>
  );
}

/** A dialog holding the check-in steps. */
function CheckInDialog({
  me,
  rescan,
  open,
  onClose,
}: {
  me: MyDay;
  rescan?: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const title = rescan
    ? 'Re-scan your face'
    : me.faceRequired && !me.enrolled
      ? 'Set up face check-in'
      : 'Mark your attendance';
  return (
    <dialog
      ref={dialog}
      className="modal mfa-prompt"
      aria-labelledby="att-prompt-title"
      onClose={onClose}
    >
      <span className="mfa-prompt-icon" aria-hidden="true">
        <Icon name="attendance" size={28} />
      </span>
      <h2 id="att-prompt-title">{title}</h2>
      {open && <CheckInFlow me={me} rescan={rescan} onClose={onClose} />}
    </dialog>
  );
}

/**
 * Asks staff to check in when they open Edura and haven't yet today. Checked on every page load
 * (sign-in, refresh, new tab), not on in-app navigation; "Later" quiets it until the next load.
 * Skipped when today is already recorded as leave.
 */
export function AttendancePrompt() {
  const [me, setMe] = useState<MyDay | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch('/api/staff-attendance/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((m: MyDay | null) => {
        setMe(m);
        if (m && !m.checkIn && m.status !== 'leave') setOpen(true);
      })
      .catch(() => {});
  }, []);

  return me ? <CheckInDialog me={me} open={open} onClose={() => setOpen(false)} /> : null;
}

/** "Check in" (and "Re-scan my face" when the Owner allowed one) on the staff attendance page. */
export function CheckInButtons({ me }: { me: MyDay }) {
  const [open, setOpen] = useState<null | 'check-in' | 'rescan'>(null);
  return (
    <>
      {!me.checkIn && (
        <button
          type="button"
          className="btn"
          onClick={() => setOpen('check-in')}
          {...hintProps(
            me.faceRequired && !me.enrolled
              ? 'attendance.staff.face_setup'
              : 'attendance.staff.check_in',
          )}
        >
          {me.faceRequired && !me.enrolled ? 'Set up face check-in' : 'Check in'}
        </button>
      )}
      {me.enrolled && me.rescanAllowed && (
        <button
          type="button"
          className="btn secondary"
          onClick={() => setOpen('rescan')}
          {...hintProps('attendance.staff.rescan')}
        >
          Re-scan my face
        </button>
      )}
      <CheckInDialog
        me={me}
        rescan={open === 'rescan'}
        open={open !== null}
        onClose={() => setOpen(null)}
      />
    </>
  );
}
