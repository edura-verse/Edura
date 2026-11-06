import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { PromotionForm } from './form';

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
  const [classes, sessions, history, report] = await Promise.all([
    apiGet<{ id: string; name: string }[]>('/academics/classes'),
    apiGet<Sess[]>('/academics/sessions'),
    apiGet<Hist[]>('/promotions/history'),
    apiGet<{ fromSession: string; toSession: string | null; action: string; count: number }[]>(
      '/promotions/report',
    ),
  ]);
  const ready = sp.classId && sp.from && sp.to;
  const cands = ready
    ? ((await apiGet<
        { userId: string; name: string; rollNo: string | null; attendancePercent: number | null }[]
      >(`/promotions/candidates?classId=${sp.classId}&sessionId=${sp.from}`)) ?? [])
    : [];
  return (
    <div className="stack">
      <PageHead
        title="Promotions"
        sub="Move students to the next session and class. Nothing happens automatically: you decide for each student."
      />
      {(sessions ?? []).length < 2 && (
        <p className="notice">
          You need at least two academic sessions (the one finishing and the one starting). Create
          them under Academic Periods.
        </p>
      )}
      <form method="get" className="inline-form form card card-body">
        <Sel label="Class" name="classId" rows={classes ?? []} val={sp.classId} />
        <Sel label="From session" name="from" rows={sessions ?? []} val={sp.from} />
        <Sel label="To session" name="to" rows={sessions ?? []} val={sp.to} />
        <button className="btn" type="submit">
          Review students
        </button>
      </form>
      {ready &&
        (cands.length === 0 ? (
          <p className="empty-state card">No enrolled students in that class for that session.</p>
        ) : (
          <PromotionForm
            fromSessionId={sp.from as string}
            toSessionId={sp.to as string}
            fromClassId={sp.classId as string}
            candidates={cands}
            classes={classes ?? []}
          />
        ))}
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
