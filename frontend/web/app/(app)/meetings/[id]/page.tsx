import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, forbiddenUnless, hasFeature, requireSession } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { SavedBoard } from './saved-board';

export const metadata = { title: 'Meeting history' };

interface Detail {
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  status: string;
  joinCode: string;
  host: string;
  mine: boolean;
  attendance: {
    userId: string;
    name: string;
    invited: boolean;
    banned: boolean;
    attended: boolean;
    firstJoinedAt: string | null;
    lastLeftAt: string | null;
    seconds: number;
    joins: number;
    removed: boolean;
  }[];
  messages: { id: string; name: string; body: string; at: string }[];
}
const t = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Karachi',
      })
    : '—';

/** Attendance, chat and the saved whiteboard of one meeting: its teacher and administrators only. */
export default async function MeetingDetail({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  forbiddenUnless(
    hasFeature(session, 'meetings') &&
      (can(session, 'meetings:host') || can(session, 'academics:manage')),
  );
  const id = (await params).id;
  const m = await apiGet<Detail>(`/meetings/${id}`);
  if (!m) notFound();
  const came = m.attendance.filter((a) => a.attended).length;
  return (
    <div className="stack">
      <p>
        <Link href="/meetings">← All meetings</Link>
      </p>
      <PageHead
        title={m.title}
        sub={`${m.host} · ${new Date(m.startsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' })} · ${came} of ${m.attendance.filter((a) => a.invited).length} attended`}
        actions={
          <>
            {m.mine && (m.status === 'live' || m.status === 'scheduled') && (
              <Link className="btn" href={`/meet/${m.joinCode}`}>
                Open the meeting
              </Link>
            )}
            <Link className="btn secondary" href={`/meetings/${m.id}/recordings`}>
              Recordings
            </Link>
          </>
        }
      />
      <Table
        id={(r) => r.userId}
        rows={m.attendance}
        empty="Nobody was invited."
        cols={[
          { h: 'Student', r: (r) => r.name },
          {
            h: 'Attendance',
            r: (r) =>
              r.attended ? (
                <Pill tone="ok">Attended</Pill>
              ) : (
                <Pill tone={m.status === 'ended' ? 'danger' : undefined}>Not joined</Pill>
              ),
          },
          { h: 'Joined', r: (r) => t(r.firstJoinedAt) },
          { h: 'Left', r: (r) => t(r.lastLeftAt) },
          { h: 'Minutes', r: (r) => Math.round(r.seconds / 60), right: true },
          { h: 'Reconnects', r: (r) => Math.max(0, r.joins - 1), right: true },
          {
            h: 'Notes',
            r: (r) =>
              [r.banned && 'Banned', r.removed && 'Removed by teacher', !r.invited && 'Not invited']
                .filter(Boolean)
                .join(' · ') || '—',
          },
        ]}
      />
      <SavedBoard meetingId={m.id} title={m.title} />
      <section className="card">
        <header className="card-head">
          <h2>Chat</h2>
        </header>
        <div className="card-body">
          {m.messages.length ? (
            <ol className="plain-list stack-sm">
              {m.messages.map((x) => (
                <li key={x.id}>
                  <span className="muted">
                    {x.name} · {t(x.at)}
                  </span>
                  <p>{x.body}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">No messages.</p>
          )}
        </div>
      </section>
    </div>
  );
}
