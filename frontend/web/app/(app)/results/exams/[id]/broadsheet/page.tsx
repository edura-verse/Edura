import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import { PrintButton } from '../../../../people-ui';
import { Pill } from '../../../../ui';
import { CsvButton } from './csv';

export const metadata = { title: 'Broadsheet' };

interface B {
  exam: { name: string; className: string; sessionName: string; status: string };
  subjects: { id: string; name: string; maxMarks: number }[];
  rows: {
    userId: string;
    name: string;
    rollNo: string | null;
    marks: Record<string, { marks: number | null; absent: boolean }>;
    total: number;
    max: number;
    percent: number;
    grade: string;
    position: number;
    passed: boolean;
  }[];
}

export default async function Broadsheet({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requirePermission('results:read');
  const b = await apiGet<B>(`/results/exams/${id}/broadsheet`);
  if (!b) notFound();
  const csv = [
    [
      'Position',
      'Roll',
      'Student',
      ...b.subjects.map((s) => `${s.name} (/${s.maxMarks})`),
      'Total',
      'Out of',
      'Percent',
      'Grade',
      'Result',
    ],
    ...b.rows.map((r) => [
      r.position,
      r.rollNo ?? '',
      r.name,
      ...b.subjects.map((s) => (r.marks[s.id]?.absent ? 'Absent' : (r.marks[s.id]?.marks ?? ''))),
      r.total,
      r.max,
      r.percent,
      r.grade,
      r.passed ? 'Pass' : 'Fail',
    ]),
  ];
  return (
    <div className="stack">
      <div className="page-head-row no-print">
        <div className="page-head">
          <h1>Broadsheet</h1>
          <p>
            {b.exam.name} · {b.exam.className} · {b.exam.sessionName}
          </p>
        </div>
        <div className="row">
          <Link className="btn secondary" href={`/results/exams/${id}`}>
            Back
          </Link>
          <CsvButton rows={csv} name={`broadsheet-${b.exam.name}`} />
          <PrintButton />
        </div>
      </div>
      <h1 className="print-only">
        {b.exam.name} · {b.exam.className}
      </h1>
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Pos.</th>
                <th>Roll</th>
                <th>Student</th>
                {b.subjects.map((s) => (
                  <th key={s.id}>
                    {s.name}
                    <br />
                    <small>/{s.maxMarks}</small>
                  </th>
                ))}
                <th>Total</th>
                <th>%</th>
                <th>Grade</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r) => (
                <tr key={r.userId}>
                  <td>{r.position}</td>
                  <td>{r.rollNo ?? '—'}</td>
                  <td>{r.name}</td>
                  {b.subjects.map((s) => (
                    <td key={s.id}>
                      {r.marks[s.id]?.absent ? 'Abs' : (r.marks[s.id]?.marks ?? '—')}
                    </td>
                  ))}
                  <td>
                    {r.total}/{r.max}
                  </td>
                  <td>{r.percent}%</td>
                  <td>{r.grade}</td>
                  <td>
                    <Pill tone={r.passed ? 'ok' : 'danger'}>{r.passed ? 'Pass' : 'Fail'}</Pill>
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
