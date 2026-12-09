'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { type JoinInfo, MeetingRoom } from './room';

const OWN: Record<string, string> = {
  RESOURCE_NOT_FOUND:
    'This meeting was not found, or you are not invited to it. Meeting links only work for the students the teacher chose.',
  MEETING_BANNED: 'The teacher has removed you from this meeting. You cannot join it again.',
  VALIDATION_FAILED: 'This meeting link is not complete. Open it again from your notification.',
};

/** Checks the link with the server (invited? banned? started?) before showing the room. */
export function JoinGate({ code }: { code: string }) {
  const [info, setInfo] = useState<JoinInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/meetings/join/${encodeURIComponent(code)}`, {
        credentials: 'same-origin',
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok) {
        setInfo(body as JoinInfo);
        setErr(null);
      } else setErr(messageFor((body as { code?: string }).code, OWN));
    } catch {
      setErr(messageFor('NETWORK'));
    }
  }, [code]);
  useEffect(() => {
    void load();
  }, [load]);
  // Not started yet: look again every 15 s, so the student is let in as soon as the teacher starts.
  useEffect(() => {
    if (info?.status !== 'scheduled') return;
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [info?.status, load]);

  const shell = (title: string, text: string) => (
    <section className="card mt-gate">
      <div className="card-body stack-sm">
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="row">
          <Link className="btn secondary" href="/meetings">
            Back to meetings
          </Link>
        </div>
      </div>
    </section>
  );
  if (err) return shell('Cannot open this meeting', err);
  if (!info) return <p className="muted">Checking the meeting…</p>;
  if (info.status === 'cancelled') return shell(info.title, 'The teacher cancelled this meeting.');
  if (info.status === 'ended') return shell(info.title, 'This meeting has ended.');
  if (info.status === 'scheduled' && info.role === 'student')
    return shell(
      info.title,
      `${info.host}'s class starts ${new Date(info.startsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. This page opens the class by itself when the teacher starts it.`,
    );
  if (info.status === 'scheduled') return <StartFirst info={info} onStarted={load} />;
  return <MeetingRoom info={info} code={code} />;
}

function StartFirst({ info, onStarted }: { info: JoinInfo; onStarted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="card mt-gate">
      <div className="card-body stack-sm">
        <h1>{info.title}</h1>
        <p>
          Planned for{' '}
          {new Date(info.startsAt).toLocaleString('en-GB', {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
          . Starting it tells every invited student that the class has begun.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const { ok, data } = await send('POST', `/meetings/${info.id}/start`);
              setBusy(false);
              if (ok) onStarted();
              else setErr(messageFor(data.code as string | undefined));
            }}
          >
            Start the meeting now
          </button>
          <Link className="btn secondary" href="/meetings">
            Back to meetings
          </Link>
        </div>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </section>
  );
}
