import Link from 'next/link';
import { pkr } from '../../../../lib/format';
import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Stat, Table } from '../../ui';

export const metadata = { title: 'Defaulters' };

interface Row {
  studentUserId: string;
  studentName: string;
  className: string | null;
  guardian: string | null;
  vouchers: number;
  overdueMinor: number;
  oldestDays: number;
  buckets: Record<string, number>;
}
interface Report {
  total: number;
  page: number;
  pageSize: number;
  totals: { overdueMinor: number; buckets: Record<string, number> };
  rows: Row[];
}
const BUCKETS = ['0-30', '31-60', '61-90', '90+'];
const PAGE = 50;

/** Who owes overdue fees, how long they have owed it, and a one-tap reminder. */
export default async function Defaulters({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; headId?: string; minDays?: string; page?: string }>;
}) {
  const s = await requirePermission('finance:read');
  const q = await searchParams;
  const page = Math.max(1, Number(q.page) || 1);
  const qs = new URLSearchParams();
  if (q.classId) qs.set('classId', q.classId);
  if (q.headId) qs.set('headId', q.headId);
  if (q.minDays) qs.set('minDays', q.minDays);
  const [r, classes, heads] = await Promise.all([
    apiGet<Report>(`/fees/reports/defaulters?${qs}&page=${page}&pageSize=${PAGE}`),
    apiClasses(),
    apiGet<{ id: string; name: string }[]>('/fees/heads'),
  ]);
  const remind = can(s, 'finance:manage');
  const link = (p: number) => `/finance/defaulters?${qs}&page=${p}`;
  return (
    <div className="stack">
      <PageHead
        title="Defaulters"
        sub="Students with fees past their due date, newest debt last. The age is counted from each voucher's due date."
        actions={
          <>
            <a
              className="btn secondary small"
              href={`/api/fees/reports/defaulters?${qs}&format=csv`}
              download
            >
              Download CSV
            </a>
            <a
              className="btn secondary small"
              href={`/api/fees/reports/defaulters?${qs}&format=xlsx`}
              download
            >
              Download Excel
            </a>
          </>
        }
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Class
          <select name="classId" defaultValue={q.classId ?? ''}>
            <option value="">All classes</option>
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Fee head
          <select name="headId" defaultValue={q.headId ?? ''}>
            <option value="">All heads</option>
            {(heads ?? []).map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Overdue at least (days)
          <input name="minDays" type="number" min={1} max={3650} defaultValue={q.minDays ?? ''} />
        </label>
        <button type="submit" className="btn">
          Apply
        </button>
      </form>
      {r && (
        <dl className="stats">
          <Stat label="Overdue in total" value={pkr(r.totals.overdueMinor)} icon="fees" hue="red" />
          {BUCKETS.map((b) => (
            <Stat
              key={b}
              label={`${b} days`}
              value={pkr(r.totals.buckets[b] ?? 0)}
              icon="fees"
              hue="blue"
            />
          ))}
        </dl>
      )}
      <Table
        rows={r?.rows ?? []}
        id={(x) => x.studentUserId}
        empty="Nobody has overdue fees for this selection."
        cols={[
          {
            h: 'Student',
            r: (x) => <Link href={`/finance/students/${x.studentUserId}`}>{x.studentName}</Link>,
          },
          { h: 'Class', r: (x) => x.className ?? '—' },
          { h: 'Guardian', r: (x) => x.guardian ?? '—' },
          { h: 'Vouchers', r: (x) => x.vouchers },
          { h: 'Oldest', r: (x) => `${x.oldestDays} days` },
          ...BUCKETS.map((b) => ({
            h: `${b} d`,
            r: (x: Row) => (x.buckets[b] ? pkr(x.buckets[b] as number) : '—'),
          })),
          { h: 'Overdue', r: (x) => <strong>{pkr(x.overdueMinor)}</strong> },
          ...(remind
            ? [
                {
                  h: '',
                  right: true,
                  r: (x: Row) => (
                    <ActionButton
                      label="Send reminder"
                      endpoint="/fees/reports/defaulters/remind"
                      body={{ studentUserIds: [x.studentUserId] }}
                      confirm={`Send ${x.studentName}'s family an in-app reminder for the overdue fees?`}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {r && r.total > PAGE && (
        <p className="row">
          {page > 1 && <Link href={link(page - 1)}>Previous</Link>}
          <span className="muted">
            Page {page} of {Math.ceil(r.total / PAGE)} ({r.total} students)
          </span>
          {page * PAGE < r.total && <Link href={link(page + 1)}>Next</Link>}
        </p>
      )}
    </div>
  );
}
