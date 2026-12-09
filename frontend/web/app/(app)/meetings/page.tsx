import Link from 'next/link';
import { apiGet, can, forbiddenUnless, hasFeature, requireSession } from '../../../lib/session';
import { AutoRefresh } from '../auto-refresh';
import { PageHead, Pill } from '../ui';
import { CancelMeeting } from './cancel';

export const metadata = { title: 'Live Meetings' };

interface M {
  id: string;
  title: string;
  startsAt: string;
  durationMin: number | null;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  joinCode: string;
  host: string;
  mine: boolean;
  invited?: number;
  attended?: number;
  mySeconds?: number;
  recordings: number;
}
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Karachi',
  });
const TONE = { live: 'ok', scheduled: 'warn', ended: undefined, cancelled: 'danger' } as const;

export default async function MeetingsPage() {
  const session = await requireSession();
  const student = session.roles.includes('student');
  forbiddenUnless(
    hasFeature(session, 'meetings') &&
      (student || can(session, 'meetings:host') || can(session, 'academics:manage')),
  );
  const host = can(session, 'meetings:host');
  const list = (await apiGet<M[]>('/meetings')) ?? [];
  const now = list.filter((m) => m.status === 'live');
  const soon = list.filter((m) => m.status === 'scheduled').reverse();
  const past = list.filter((m) => m.status === 'ended' || m.status === 'cancelled');

  const row = (m: M) => (
    <li key={m.id} className="mt-row">
      <div>
        <strong>{m.title}</strong>
        <span className="muted">
          {' '}
          · {when(m.startsAt)}
          {m.durationMin ? ` · ${m.durationMin} min` : ''}
          {student || !m.mine ? ` · ${m.host}` : ''}
        </span>
        <div className="muted">
          {student
            ? m.status === 'ended'
              ? `You attended ${Math.round((m.mySeconds ?? 0) / 60)} min`
              : ''
            : `${m.invited} invited${m.status === 'ended' ? ` · ${m.attended} attended` : ''}`}
        </div>
      </div>
      <div className="row">
        <Pill tone={TONE[m.status]}>{m.status === 'live' ? 'Live now' : m.status}</Pill>
        {(m.status === 'live' || m.status === 'scheduled') && (m.mine || student) && (
          <Link className="btn small" href={`/meet/${m.joinCode}`}>
            {m.status === 'live' ? 'Join' : m.mine ? 'Open' : 'Details'}
          </Link>
        )}
        {m.status === 'scheduled' && m.mine && <CancelMeeting id={m.id} />}
        {!student && (m.status === 'ended' || m.mine) && (
          <Link className="btn small ghost" href={`/meetings/${m.id}`}>
            {m.status === 'ended' ? 'Attendance & board' : 'Details'}
          </Link>
        )}
        {m.recordings > 0 && (
          <Link className="btn small ghost" href={`/meetings/${m.id}/recordings`}>
            Recordings ({m.recordings})
          </Link>
        )}
      </div>
    </li>
  );
  const section = (title: string, rows: M[], empty: string) => (
    <section className="card">
      <header className="card-head">
        <h2>{title}</h2>
      </header>
      <div className="card-body">
        {rows.length ? (
          <ul className="plain-list stack-sm">{rows.map(row)}</ul>
        ) : (
          <p className="muted">{empty}</p>
        )}
      </div>
    </section>
  );
  return (
    <div className="stack">
      <AutoRefresh seconds={30} />
      <PageHead
        title="Live Meetings"
        sub={
          student
            ? 'Online classes your teachers invited you to.'
            : 'Teach online: video, a shared whiteboard and chat.'
        }
        actions={
          host && (
            <Link className="btn" href="/meetings/new">
              New meeting
            </Link>
          )
        }
      />
      {section('Live now', now, 'No meeting is live right now.')}
      {section('Upcoming', soon, student ? 'No upcoming classes.' : 'Nothing scheduled.')}
      {section('History', past, 'No past meetings yet.')}
    </div>
  );
}
