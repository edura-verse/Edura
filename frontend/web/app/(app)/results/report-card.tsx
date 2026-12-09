import { type Brand, SchoolLogo } from '../school-logo';
import { Pill } from '../ui';

export interface Card {
  school: { name: string; address: string | null; phone: string | null } | null;
  exam: { name: string; className: string; sessionName: string; status: string };
  subjects: { id: string; name: string; maxMarks: number; passMarks: number }[];
  result: {
    name: string;
    rollNo: string | null;
    marks: Record<string, { marks: number | null; absent: boolean }>;
    total: number;
    max: number;
    percent: number;
    grade: string;
    position: number;
    passed: boolean;
  };
  classSize: number;
  attendance: { present: number; total: number; percent: number | null };
  remarks: { category: string; remark: string; author: string }[];
  skills: { name: string; rating: number; maxRating: number; comment: string | null }[];
}

/** One printable report card; the numbers are calculated by the backend from the actual marks. */
export function ReportCard({ c, brand }: { c: Card; brand?: Brand }) {
  const r = c.result;
  return (
    <section className="card card-body">
      {brand && (
        <div className="brand-band" style={{ background: brand.brandColor ?? undefined }} />
      )}
      {brand?.hasLogo && <SchoolLogo code={brand.code} height={56} />}
      <h1>{c.school?.name}</h1>
      <p className="muted">{[c.school?.address, c.school?.phone].filter(Boolean).join(' · ')}</p>
      <h2>
        Report card · {c.exam.name} ({c.exam.sessionName})
      </h2>
      <p>
        <strong>{r.name}</strong> · {c.exam.className}
        {r.rollNo ? ` · Roll ${r.rollNo}` : ''}
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Subject</th>
              <th>Maximum</th>
              <th>Passing</th>
              <th>Obtained</th>
            </tr>
          </thead>
          <tbody>
            {c.subjects.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>{s.maxMarks}</td>
                <td>{s.passMarks}</td>
                <td>{r.marks[s.id]?.absent ? 'Absent' : (r.marks[s.id]?.marks ?? '—')}</td>
              </tr>
            ))}
            <tr>
              <td>
                <strong>Total</strong>
              </td>
              <td>
                <strong>{r.max}</strong>
              </td>
              <td />
              <td>
                <strong>{r.total}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Percentage <strong>{r.percent}%</strong> · Grade <strong>{r.grade}</strong> · Position{' '}
        <strong>{r.position}</strong> of {c.classSize} ·{' '}
        <Pill tone={r.passed ? 'ok' : 'danger'}>{r.passed ? 'Pass' : 'Fail'}</Pill>
      </p>
      {c.attendance.total > 0 && (
        <p>
          Attendance: {c.attendance.present} of {c.attendance.total} days ({c.attendance.percent}%)
        </p>
      )}
      {c.skills.length > 0 && (
        <>
          <h3>Skills and abilities</h3>
          <ul className="todo">
            {c.skills.map((k) => (
              <li key={k.name}>
                <span>
                  {k.name}:{' '}
                  <strong>
                    {k.rating}/{k.maxRating}
                  </strong>
                  {k.comment ? ` — ${k.comment}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {c.remarks.length > 0 && (
        <>
          <h3>Teacher remarks</h3>
          <ul className="todo">
            {c.remarks.map((m) => (
              <li key={m.remark}>
                <span>
                  {m.remark} <small className="muted">— {m.author}</small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
