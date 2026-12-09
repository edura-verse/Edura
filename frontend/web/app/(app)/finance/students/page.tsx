import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { classLabel, type FeeStudent } from '../../fees/shared';

export const metadata = { title: 'Student fee record' };

/** Find a student by roll number, admission number or name; a roll number repeats across classes. */
export default async function StudentFeeSearch({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requirePermission('fees:read');
  const q = ((await searchParams).q ?? '').trim().slice(0, 80);
  const hits = q
    ? ((await apiGet<FeeStudent[]>(`/fees/students?q=${encodeURIComponent(q)}`)) ?? [])
    : [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Student fee record</h1>
        <p>
          Everything a student was billed and paid. Search by roll number, admission number or name.
        </p>
      </div>
      <form method="get" className="inline-form form card card-body">
        <label>
          Roll number, admission number or name
          <input name="q" defaultValue={q} maxLength={80} required />
        </label>
        <button type="submit" className="btn">
          Search
        </button>
      </form>
      {q && hits.length === 0 && <p className="empty-state card">No student matches “{q}”.</p>}
      {hits.length > 0 && (
        <section className="card">
          {hits.length > 1 && (
            <header>
              <p className="muted">
                {hits.length} students match. A roll number is used once in each class, so pick by
                class.
              </p>
            </header>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Class</th>
                  <th>Roll No.</th>
                  <th>Admission No.</th>
                  <th>Guardian</th>
                </tr>
              </thead>
              <tbody>
                {hits.map((s) => (
                  <tr key={s.userId}>
                    <td>
                      <Link href={`/finance/students/${s.userId}`}>{s.name}</Link>
                    </td>
                    <td>{classLabel(s) ?? '—'}</td>
                    <td>{s.rollNo ?? '—'}</td>
                    <td>{s.admissionNo ?? '—'}</td>
                    <td>{s.guardian ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
