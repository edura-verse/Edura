import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { PageHead, Pill } from '../../../ui';

export const metadata = { title: 'Homework' };

interface D {
  id: string;
  title: string;
  instructions: string | null;
  dueOn: string;
  maxMarks: number | null;
  attachmentRef: string | null;
  className: string;
  subject: string | null;
  students: {
    userId: string;
    name: string;
    submitted: boolean;
    answer: string | null;
    attachmentRef: string | null;
    isLate: boolean;
    marks: number | null;
    feedback: string | null;
  }[];
}

export default async function HomeworkDetail({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('homework:manage');
  const d = await apiGet<D>(`/homework/${(await params).id}`);
  if (!d) notFound();
  return (
    <div className="stack">
      <PageHead
        title={d.title}
        sub={`${d.className}${d.subject ? ` · ${d.subject}` : ''} · due ${fmtDate(d.dueOn)}${d.maxMarks ? ` · out of ${d.maxMarks}` : ''}`}
        actions={
          <Link className="btn secondary" href="/academics/homework">
            Back
          </Link>
        }
      />
      {d.instructions && <p>{d.instructions}</p>}
      {d.students.map((s) => (
        <section key={s.userId} className="card card-body stack-sm">
          <h2>
            {s.name}{' '}
            {s.submitted ? (
              <Pill tone={s.isLate ? 'warn' : 'ok'}>
                {s.isLate ? 'Handed in late' : 'Handed in'}
              </Pill>
            ) : (
              <Pill>Not handed in</Pill>
            )}{' '}
            {s.marks !== null && (
              <Pill tone="ok">
                {s.marks}
                {d.maxMarks ? `/${d.maxMarks}` : ''}
              </Pill>
            )}
          </h2>
          {s.submitted && (
            <p>
              {s.answer} {s.attachmentRef && <em>({s.attachmentRef})</em>}
            </p>
          )}
          {s.submitted && (
            <DataForm
              inline
              method="PUT"
              endpoint={`/homework/${d.id}/grade/${s.userId}`}
              submit="Save grade"
              reset={false}
              fields={[
                {
                  name: 'marks',
                  label: 'Marks',
                  type: 'number',
                  step: '0.5',
                  min: 0,
                  max: d.maxMarks ?? 1000,
                  defaultValue: s.marks ?? undefined,
                },
                {
                  name: 'feedback',
                  label: 'Feedback',
                  defaultValue: s.feedback ?? '',
                  maxLength: 1000,
                },
              ]}
            />
          )}
        </section>
      ))}
    </div>
  );
}
