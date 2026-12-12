import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { ClassPicker } from './picker';

export const metadata = { title: 'Promotions' };

interface Sess {
  id: string;
  name: string;
  isCurrent: boolean;
}
interface Hist {
  id: string;
  student: string;
  action: string;
  fromClass: string;
  toClass: string | null;
  fromSession: string;
  toSession: string | null;
  decidedAt: string;
  decidedBy: string;
  note: string | null;
}
type Sp = { classId?: string; from?: string; to?: string };

export default async function PromotionsPage({ searchParams }: { searchParams: Promise<Sp> }) {
  await requirePermission('academics:manage');
  const sp = await searchParams;
  type Cls = { id: string; name: string; sectionName: string; students: number };
  const [sessions, history, report, ended] = await Promise.all([
    apiGet<Sess[]>('/academics/sessions'),
    apiGet<Hist[]>('/promotions/history'),
    apiGet<{ fromSession: string; toSession: string | null; action: string; count: number }[]>(
      '/promotions/report',
    ),
    apiGet<{ id: string; name: string; endsOn: string; nextYear: string | null }[]>(
      '/promotions/ended-years',
    ),
  ]);
  // Classes belong to a year: the picker's class list follows "From year".
  const years = sessions ?? [];
  const classLists = await Promise.all(
    years.map((y) => apiGet<Cls[]>(`/academics/classes?sessionId=${y.id}`)),
  );
  const classesByYear = Object.fromEntries(
    years.map((y, i) => [
      y.id,
      (classLists[i] ?? []).map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` })),
    ]),
  );
  return (
    <div className="stack">
      <PageHead
        title="Promotions"
        sub="At year end every class moves up one level by itself. Hold back a student, promote all classes yourself, or decide class by class."
      />
      {(ended ?? []).map((y) => (
        <p key={y.id} className="notice" role="status">
          {y.name} ended on {fmtDate(y.endsOn)}.{' '}
          {y.nextYear
            ? `Its students move into ${y.nextYear} automatically; use Promote all classes to do it now.`
            : 'Create the next academic year under Academic Periods so its students can be promoted.'}
        </p>
      ))}
      {years.length > 0 && (
        <form
          method="get"
          action="/academics/promotions/year-end"
          className="card card-body stack-sm"
        >
          <h2>Promote all classes</h2>
          <p className="muted">
            Every class moves up one level (PG → Nursery → KG → Grade 1 … Grade 12) into the next
            academic year. Students marked <b>Hold back</b> repeat their class with the newly
            promoted students, and the highest class graduates to Alumni. This also happens by
            itself the first time Edura is used after the year&apos;s last day, once the next year
            exists.
          </p>
          <div className="inline-form form">
            <label>
              Year that is ending
              <select name="from" defaultValue={years.find((y) => y.isCurrent)?.id ?? ''} required>
                <option value="">Choose…</option>
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                    {y.isCurrent ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn secondary">
              Preview
            </button>
          </div>
        </form>
      )}
      <h2>Class by class</h2>
      {years.length < 2 && (
        <p className="notice">
          You need at least two academic years (the one finishing and the one starting). Create them
          under Academic Periods, then copy last year's classes into the new year from Classes &amp;
          Year Groups.
        </p>
      )}
      <ClassPicker
        years={years}
        classesByYear={classesByYear}
        from={sp.from}
        to={sp.to}
        classId={sp.classId}
      />
      <h2>Promotion report</h2>
      <Table
        rows={report ?? []}
        id={(r) => `${r.fromSession}${r.toSession}${r.action}`}
        empty="No promotions recorded yet."
        cols={[
          { h: 'From', r: (r) => r.fromSession },
          { h: 'To', r: (r) => r.toSession ?? '—' },
          { h: 'Decision', r: (r) => <Pill>{r.action}</Pill> },
          { h: 'Students', r: (r) => r.count },
        ]}
      />
      <h2>History</h2>
      <Table
        rows={history ?? []}
        id={(h) => h.id}
        empty="Nothing yet."
        cols={[
          { h: 'Date', r: (h) => fmtDate(h.decidedAt.slice(0, 10)) },
          { h: 'Student', r: (h) => h.student },
          { h: 'Decision', r: (h) => <Pill>{h.action}</Pill> },
          { h: 'From', r: (h) => `${h.fromClass} (${h.fromSession})` },
          {
            h: 'To',
            r: (h) => (h.toClass ? `${h.toClass}${h.toSession ? ` (${h.toSession})` : ''}` : '—'),
          },
          { h: 'By', r: (h) => h.decidedBy },
        ]}
      />
    </div>
  );
}
