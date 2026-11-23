import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { PromotionForm } from './form';
import { YearEnd } from './year-end';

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
  // Classes belong to a year: the class list follows "From year", targets come from "To year".
  const [fromClasses, toClasses] = await Promise.all([
    sp.from ? apiGet<Cls[]>(`/academics/classes?sessionId=${sp.from}`) : Promise.resolve(null),
    sp.to ? apiGet<Cls[]>(`/academics/classes?sessionId=${sp.to}`) : Promise.resolve(null),
  ]);
  const ready = sp.classId && sp.from && sp.to;
  const cands = ready
    ? ((await apiGet<
        {
          userId: string;
          name: string;
          rollNo: string | null;
          attendancePercent: number | null;
          holdBack: boolean;
        }[]
      >(`/promotions/candidates?classId=${sp.classId}&sessionId=${sp.from}`)) ?? [])
    : [];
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
      {(sessions ?? []).length > 0 && <YearEnd years={sessions ?? []} />}
      <h2>Class by class</h2>
      {(sessions ?? []).length < 2 && (
        <p className="notice">
          You need at least two academic years (the one finishing and the one starting). Create them
          under Academic Periods, then copy last year's classes into the new year from Classes &amp;
          Year Groups.
        </p>
      )}
      <form method="get" className="inline-form form card card-body">
        <Sel label="From year" name="from" rows={sessions ?? []} val={sp.from} />
        <Sel label="To year" name="to" rows={sessions ?? []} val={sp.to} />
        {fromClasses && (
          <Sel
            label="Class"
            name="classId"
            rows={fromClasses.map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` }))}
            val={sp.classId}
          />
        )}
        <button className="btn" type="submit">
          {fromClasses ? 'Review students' : 'Show classes'}
        </button>
      </form>
      {sp.to && toClasses && toClasses.length === 0 && (
        <p className="notice">
          The year you are promoting into has no classes yet. Open Classes &amp; Year Groups, choose
          that year and copy the structure from last year first.
        </p>
      )}
      {ready && (
        <PromotionForm
          fromSessionId={sp.from as string}
          toSessionId={sp.to as string}
          fromClassId={sp.classId as string}
          candidates={cands}
          nextClasses={toClasses ?? []}
          sameYearClasses={fromClasses ?? []}
        />
      )}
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

function Sel({
  label,
  name,
  rows,
  val,
}: {
  label: string;
  name: string;
  rows: { id: string; name: string }[];
  val?: string;
}) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={val ?? ''} required>
        <option value="">Choose…</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
    </label>
  );
}
