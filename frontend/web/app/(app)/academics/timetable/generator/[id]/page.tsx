import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, hasFeature, requirePermission } from '../../../../../../lib/session';
import { AutoRefresh } from '../../../../auto-refresh';
import { Bar, Card, PageHead, Pill } from '../../../../ui';
import { type Entry, Grid, type Period } from '../../grid';
import { dateOf, stateOf, type VersionDetail } from '../shared';
import { VersionActions } from './version-actions';

export const metadata = { title: 'Timetable version' };

interface Setup {
  classes: { id: string; name: string }[];
  teachers: { userId: string; name: string }[];
  rooms: { id: string; name: string }[];
}
type Row = Entry & { classId: string; className: string };

const BREAKDOWN: [keyof NonNullable<VersionDetail['breakdown']>, string][] = [
  ['teacherGaps', 'Free periods between a teacher’s lessons'],
  ['subjectRepeats', 'A subject twice in one day for a class'],
  ['notPreferred', 'Lessons outside a teacher’s preferred hours'],
  ['consecutive', 'Long runs of lessons for one teacher'],
  ['dailyBalance', 'Uneven load across the days'],
];

export default async function VersionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ classId?: string; teacherId?: string; roomId?: string }>;
}) {
  const s = await requirePermission('academics:manage');
  const { id } = await params;
  const sp = await searchParams;
  if (!hasFeature(s, 'timetable_generator')) notFound();
  const v = await apiGet<VersionDetail>(`/timetable/versions/${id}`);
  if (!v) notFound();
  const st = stateOf(v);
  const working = v.generationStatus === 'queued' || v.generationStatus === 'running';
  const done = v.generationStatus === 'done' || v.generationStatus === 'none';
  const check =
    v.status === 'draft' && done
      ? await apiGet<{ hard: string[]; missing: string[] }>(`/timetable/versions/${id}/check`)
      : null;
  const setup = done ? await apiGet<Setup>(`/timetable/scheduling?campusId=${v.campusId}`) : null;
  const q = new URLSearchParams(
    Object.entries({ classId: sp.classId, teacherUserId: sp.teacherId, roomId: sp.roomId }).filter(
      (e): e is [string, string] => Boolean(e[1]),
    ),
  ).toString();
  const entries =
    q && done ? ((await apiGet<Row[]>(`/timetable/versions/${id}/entries?${q}`)) ?? []) : [];
  const periods = v.periods as Period[];
  const classNames = new Map((setup?.classes ?? []).map((c) => [c.id, c.name]));
  const picked = [
    sp.classId && classNames.get(sp.classId),
    sp.teacherId && setup?.teachers.find((t) => t.userId === sp.teacherId)?.name,
    sp.roomId && setup?.rooms.find((r) => r.id === sp.roomId)?.name,
  ].filter(Boolean);
  return (
    <div className="stack">
      {working && <AutoRefresh seconds={2} />}
      <PageHead
        title={v.name}
        sub={`${v.campus} · made ${dateOf(v.createdAt)}${v.createdBy ? ` by ${v.createdBy}` : ''}`}
        actions={
          <Link className="btn secondary" href="/academics/timetable/generator">
            All versions
          </Link>
        }
      />
      <Card>
        <div className="row">
          <Pill tone={st.tone}>{st.label}</Pill>
          {v.status === 'published' && (
            <span className="muted">Live since {dateOf(v.publishedAt)}.</span>
          )}
          {v.status === 'archived' && (
            <span className="muted">Replaced by a newer timetable. Kept for reference.</span>
          )}
          {v.decisionNote && v.status === 'draft' && (
            <span className="alert">Sent back: {v.decisionNote}</span>
          )}
        </div>
        {working && (
          <div className="stack-sm">
            <p>{v.stage ?? 'Working'}…</p>
            <Bar percent={v.progress} />
            <p className="muted">
              This page updates by itself. You can leave it: the work continues.
            </p>
          </div>
        )}
        {v.generationStatus === 'failed' && (
          <p role="alert" className="alert">
            The generator could not finish: {v.error ?? 'unknown problem'}. Delete this draft and
            try again.
          </p>
        )}
        {done && v.source === 'generated' && v.quality !== null && (
          <div className="stack-sm">
            <h2>
              {v.outcome === 'complete'
                ? `A feasible timetable was found. Quality score ${v.quality} / 100.`
                : `A partial timetable was found: ${v.unplaced.reduce((n, u) => n + u.count, 0)} lessons could not be placed. Quality score ${v.quality} / 100 for the lessons that were.`}
            </h2>
            <p className="muted">
              Every rule is followed for the lessons placed (no double-booked class, teacher or
              room, no lessons in breaks or on closed days). The score rates how pleasant it is; it
              does not claim to be the best possible.
            </p>
            {v.breakdown && (
              <ul className="plain">
                {BREAKDOWN.map(([k, label]) => (
                  <li key={k}>
                    {label}: <strong>{v.breakdown?.[k] ?? 0}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>

      {v.unplaced.length > 0 && (
        <Card title="Lessons that could not be placed">
          <ul className="plain">
            {v.unplaced.map((u) => (
              <li key={`${u.classId}-${u.subjectId}`}>
                <strong>{u.count}</strong> {u.count === 1 ? 'lesson' : 'lessons'}: {u.reason}
              </li>
            ))}
          </ul>
          <p className="muted">
            Fix the cause in Scheduling setup (more periods, another teacher, a bigger room) and
            make the timetable again, or place the missing lessons by hand.
          </p>
        </Card>
      )}
      {v.issues.length > 0 && (
        <Card title="Things to know">
          <ul className="plain">
            {v.issues.map((i) => (
              <li
                key={`${i.code}-${i.message}`}
                className={i.severity === 'error' ? 'alert' : undefined}
              >
                {i.message}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {check && (check.hard.length > 0 || check.missing.length > 0) && (
        <Card title="Check">
          {check.hard.length > 0 && (
            <>
              <p className="alert">These break a rule and must be fixed before it can be sent:</p>
              <ul className="plain">
                {check.hard.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </>
          )}
          {check.missing.length > 0 && (
            <>
              <p className="muted">
                Still missing (allowed, but the class has fewer lessons than planned):
              </p>
              <ul className="plain">
                {check.missing.slice(0, 15).map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      <VersionActions
        id={v.id}
        status={v.status}
        generationStatus={v.generationStatus}
        approvalRequestId={v.approvalRequestId}
        blocked={(check?.hard.length ?? 0) > 0}
      />

      {done && setup && (
        <>
          <h2>Look at it</h2>
          <form className="inline-form form card card-body" method="get">
            <label>
              Class
              <select name="classId" defaultValue={sp.classId ?? ''}>
                <option value="">—</option>
                {setup.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Teacher
              <select name="teacherId" defaultValue={sp.teacherId ?? ''}>
                <option value="">—</option>
                {setup.teachers.map((t) => (
                  <option key={t.userId} value={t.userId}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Room
              <select name="roomId" defaultValue={sp.roomId ?? ''}>
                <option value="">—</option>
                {setup.rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" type="submit">
              Show
            </button>
          </form>
          {q ? (
            <Grid
              heading={
                picked.length
                  ? { kind: 'Timetable (this version)', name: picked.join(' · ') }
                  : undefined
              }
              days={v.days}
              periods={periods}
              entries={entries}
              courses={[]}
              teachers={[]}
              rooms={[]}
              canEdit={false}
            />
          ) : (
            <p className="empty-state card">Choose a class, teacher or room to see this version.</p>
          )}
        </>
      )}
    </div>
  );
}
