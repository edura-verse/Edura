import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';

export const metadata = { title: 'Activity results' };

interface R {
  assignment: { activity: string; level: number; dueOn: string | null };
  students: {
    userId: string;
    name: string;
    attempts: number;
    best: number | null;
    total: number;
    lastAt: string | null;
  }[];
}

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('assessments:read');
  const r = await apiGet<R>(`/literacy/assignments/${(await params).id}`);
  if (!r) notFound();
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/literacy">← Early literacy</Link>
        </p>
      </div>
      <PageHead
        title={`${r.assignment.activity}, level ${r.assignment.level}`}
        sub={r.assignment.dueOn ? `Due ${r.assignment.dueOn}` : undefined}
      />
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Goes</th>
                <th>Best score</th>
                <th>Last go</th>
              </tr>
            </thead>
            <tbody>
              {r.students.map((s) => (
                <tr key={s.userId}>
                  <td>
                    <Link href={`/students/${s.userId}`}>{s.name}</Link>
                  </td>
                  <td>{s.attempts}</td>
                  <td>
                    {s.best === null ? (
                      <span className="status warn">Not done</span>
                    ) : (
                      `${s.best} / ${s.total}`
                    )}
                  </td>
                  <td className="muted">
                    {s.lastAt ? new Date(s.lastAt).toLocaleDateString('en-GB') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
