import Link from 'next/link';
import { fmtDate, todayPk } from '../../../../lib/format';
import { apiClasses, apiGet, can, requireSession } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { opts, PageHead, Pill, SideCard, Table } from '../../ui';
import { SubmitForm } from './submit-form';

export const metadata = { title: 'Homework' };

interface Hw {
  id: string;
  title: string;
  className: string;
  subject: string | null;
  dueOn: string;
  submitted: number;
  graded: number;
  students: number;
}
interface Mine {
  id: string;
  title: string;
  instructions: string | null;
  dueOn: string;
  subject: string | null;
  studentUserId: string;
  studentName: string;
  status: string;
  isLate: boolean;
  marks: number | null;
  maxMarks: number | null;
  feedback: string | null;
  attachmentRef: string | null;
}
const TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  graded: 'ok',
  submitted: 'ok',
  overdue: 'danger',
  pending: 'warn',
};

export default async function HomeworkPage() {
  const s = await requireSession();
  if (!can(s, 'homework:manage')) {
    const mine = (await apiGet<Mine[]>('/homework/mine')) ?? [];
    const student = s.roles.includes('student');
    return (
      <div className="stack">
        <PageHead
          title="Homework"
          sub={
            student ? 'Your homework. Hand it in before the due date.' : "Your children's homework."
          }
        />
        {mine.length === 0 && <p className="empty-state card">No homework yet.</p>}
        {mine.map((h) => (
          <section key={`${h.id}${h.studentUserId}`} className="card card-body stack-sm">
            <h2>
              {h.title}{' '}
              <Pill tone={TONE[h.status]}>
                {h.status}
                {h.isLate ? ' (late)' : ''}
              </Pill>
            </h2>
            <p className="muted">
              {[h.studentName, h.subject, `due ${fmtDate(h.dueOn)}`].filter(Boolean).join(' · ')}
            </p>
            {h.instructions && <p>{h.instructions}</p>}
            {h.attachmentRef && <p>Attachment: {h.attachmentRef}</p>}
            {h.marks !== null && (
              <p>
                Marks:{' '}
                <strong>
                  {h.marks}
                  {h.maxMarks ? ` / ${h.maxMarks}` : ''}
                </strong>
                {h.feedback ? ` · ${h.feedback}` : ''}
              </p>
            )}
            {student && h.status !== 'graded' && (
              <SubmitForm id={h.id} resubmit={h.status === 'submitted'} />
            )}
          </section>
        ))}
      </div>
    );
  }
  const admin = can(s, 'academics:manage');
  const dates = await apiGet<{ today: string; max: string | null; suggested: string }>(
    '/homework/dates',
  );
  const [list, classes, subjects] = await Promise.all([
    apiGet<Hw[]>('/homework'),
    apiClasses(),
    apiGet<{ id: string; name: string }[]>('/academics/subjects'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Homework"
        sub="Assign homework to classes, collect submissions, and give feedback and marks."
      />
      <div className="page-split">
        <Table
          title="Homework"
          unit={['assignment', 'assignments']}
          rows={list ?? []}
          id={(h) => h.id}
          empty="No homework yet."
          cols={[
            { h: 'Title', r: (h) => <Link href={`/academics/homework/${h.id}`}>{h.title}</Link> },
            { h: 'Class', r: (h) => h.className },
            { h: 'Subject', r: (h) => h.subject ?? '—' },
            {
              h: 'Due',
              r: (h) => (
                <Pill tone={h.dueOn < todayPk() ? 'warn' : undefined}>{fmtDate(h.dueOn)}</Pill>
              ),
            },
            { h: 'Handed in', r: (h) => `${h.submitted} / ${h.students}` },
            { h: 'Graded', r: (h) => h.graded },
          ]}
        />
        <div className="side-stack">
          <SideCard icon="book" title="Assign homework">
            <DataForm
              endpoint="/homework"
              campus="one"
              submit="Assign"
              goto="/academics/homework/{id}"
              fields={[
                {
                  name: 'classId',
                  label: 'Class',
                  type: 'select',
                  required: true,
                  options: opts(
                    (classes ?? []).filter(
                      (c) => admin || c.classTeacherUserId === s.userId || true,
                    ),
                    (c) => c.id,
                    (c) => c.name,
                  ),
                },
                {
                  name: 'subjectId',
                  label: 'Subject',
                  type: 'select',
                  options: opts(
                    subjects ?? [],
                    (c) => c.id,
                    (c) => c.name,
                  ),
                },
                { name: 'title', label: 'Title', required: true, maxLength: 100 },
                { name: 'instructions', label: 'Instructions', type: 'textarea', maxLength: 3000 },
                {
                  name: 'dueOn',
                  label: 'Due date',
                  type: 'date',
                  required: true,
                  defaultValue: dates?.suggested,
                  minDate: dates?.today,
                  maxDate: dates?.max ?? undefined,
                  hint: 'Starts on the next working day. It cannot be in the past or after the academic year ends.',
                },
                { name: 'maxMarks', label: 'Maximum marks', type: 'number', min: 1, max: 1000 },
                {
                  name: 'attachmentRef',
                  label: 'Attachment link',
                  maxLength: 300,
                  hint: 'A link to a file. Direct file upload is not enabled yet.',
                },
              ]}
            />
          </SideCard>
        </div>
      </div>
    </div>
  );
}
