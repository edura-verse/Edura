'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';

interface Reminder {
  students: number;
  quotes: { id: string; label: string; campus: string; students: number }[];
  payment: { contact: string | null; instructions: string | null; qr: string | null } | null;
  /** Changes with each sign-in: the reminder shows once per session, not on every page load. */
  seenKey: string;
}

const SEEN = 'edura.pending-reminder-seen';

/** wa.me wants the number in international form, digits only. */
// ponytail: assumes a Pakistani number when it starts with 0 (Edura's payment contact is one).
function whatsappNumber(contact: string | null): string | null {
  const d = (contact ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return `92${d.slice(1)}`;
  return d;
}

/**
 * After sign-in, tells the super admin (all campuses) and vice administrators (their campus) how
 * many students are still unpaid on quotes posted over 24 hours ago, with Edura's payment QR and a
 * WhatsApp button to reach Edura support.
 */
export function PendingPaymentReminder({ school }: { school: string | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [r, setR] = useState<Reminder | null>(null);
  const [contact, setContact] = useState(false);

  useEffect(() => {
    fetch('/api/quotes/reminder', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((x: Reminder | null) => {
        if (!x?.students) return;
        try {
          if (localStorage.getItem(SEEN) === x.seenKey) return;
          localStorage.setItem(SEEN, x.seenKey);
        } catch {
          // Storage blocked: show it anyway (better every load than never).
        }
        setR(x);
        dialog.current?.showModal();
      })
      .catch(() => {});
  }, []);

  const n = r?.students ?? 0;
  const plural = n === 1 ? 'student is' : 'students are';
  const wa = whatsappNumber(r?.payment?.contact ?? null);
  const text = r
    ? `Assalam o Alaikum Edura support. This is ${school ?? 'our organization'}. ${n} ${plural} still pending payment on ${r.quotes
        .map((q) => `${q.label} (${q.students})`)
        .join(', ')}. Please help us complete the payment.`
    : '';

  return (
    <dialog ref={dialog} className="modal mfa-prompt" aria-labelledby="pay-reminder-title">
      <span className="mfa-prompt-icon" aria-hidden="true">
        <Icon name="fees" size={28} />
      </span>
      <h2 id="pay-reminder-title">
        {n} {plural} still pending
      </h2>
      <p>
        Their quote was posted more than 24 hours ago and is not paid yet. Until it is, they and
        their parents cannot sign in or use anything. Make the payment or contact Edura support
        quickly.
      </p>
      <ul className="reminder-quotes">
        {r?.quotes.map((q) => (
          <li key={q.id}>
            <Link href={`/quotes/${q.id}`} onClick={() => dialog.current?.close()}>
              {q.label}
            </Link>{' '}
            · {q.campus} · {q.students} student{q.students === 1 ? '' : 's'}
          </li>
        ))}
      </ul>
      {contact && (
        <div className="reminder-pay">
          {r?.payment?.qr ? (
            <figure>
              {/* biome-ignore lint/performance/noImgElement: a data: URL set in Edura's portal */}
              <img src={r.payment.qr} alt="Edura payment QR code" width={200} height={200} />
              <figcaption>Scan to pay</figcaption>
            </figure>
          ) : (
            <p className="muted">Edura has not set up a payment QR yet: contact support below.</p>
          )}
          {r?.payment?.instructions && <p className="reminder-how">{r.payment.instructions}</p>}
          {r?.payment?.contact && <p className="muted">Edura support: {r.payment.contact}</p>}
          {wa && (
            <a
              className="btn whatsapp"
              href={`https://wa.me/${wa}?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Contact on WhatsApp
            </a>
          )}
        </div>
      )}
      <div className="mfa-prompt-actions">
        <button type="button" className="btn ghost" onClick={() => dialog.current?.close()}>
          Later
        </button>
        {!contact && (
          <button type="button" className="btn" onClick={() => setContact(true)}>
            Contact Edura
          </button>
        )}
      </div>
    </dialog>
  );
}
