import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { ModalButton } from '../../../modal-button';
import { displayName, PageHead, Pill } from '../../../ui';
import { HomeworkRows, type Student } from './rows';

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
  overdue: boolean;
  today: string;
  lastDueOn: string | null;
  students: Student[];
}

export default async function HomeworkDetail({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('homework:manage');
  const d = await apiGet<D>(`/homework/${(await params).id}`);
  if (!d) notFound();
  const students = d.students.map((s) => ({ ...s, name: displayName(s.name) }));
  const handedIn = students.filter((s) => s.submitted).length;
  const graded = students.filter((s) => s.marks !== null).length;
  return (
    <div className="stack">
      <PageHead
        title={d.title}
        sub={`${d.className}${d.subject ? ` · ${d.subject}` : ''} · Due ${fmtDate(d.dueOn)}${d.maxMarks ? ` · Out of ${d.maxMarks}` : ''}`}
        actions={
          <span className="row">
            <Link className="btn secondary" href="/academics/homework">
              Back
            </Link>
            <ModalButton label="Edit" title="Edit homework" icon={null} className="btn secondary">
              <DataForm
                method="PATCH"
                endpoint={`/homework/${d.id}`}
                submit="Save changes"
                done="Homework saved."
                fields={[
                  {
                    name: 'title',
                    label: 'Title',
                    required: true,
                    maxLength: 100,
                    defaultValue: d.title,
                  },
                  {
                    name: 'instructions',
                    label: 'Instructions',
                    type: 'textarea',
                    maxLength: 3000,
                    defaultValue: d.instructions ?? '',
                  },
                  {
                    name: 'dueOn',
                    label: 'Due date',
                    type: 'date',
                    required: true,
                    defaultValue: d.dueOn,
                    minDate: d.today,
                    maxDate: d.lastDueOn ?? undefined,
                  },
                  {
                    name: 'maxMarks',
                    label: 'Maximum marks',
                    type: 'number',
                    min: 1,
                    max: 1000,
                    defaultValue: d.maxMarks ?? undefined,
                  },
                  {
                    name: 'attachmentRef',
                    label: 'Attachment link',
                    maxLength: 300,
                    defaultValue: d.attachmentRef ?? '',
                  },
                ]}
              />
            </ModalButton>
            <ActionButton
              label="Delete"
              tone="danger"
              method="DELETE"
              endpoint={`/homework/${d.id}`}
              confirm={`Delete “${d.title}”? Every hand-in and mark for it is removed too. This cannot be undone.`}
              redirectTo="/academics/homework"
            />
          </span>
        }
      />
      <p className="row wrap">
        {d.overdue && <Pill tone="danger">Overdue</Pill>}
        <Pill tone="ok">{handedIn} handed in</Pill>
        <Pill tone={students.length - handedIn ? 'warn' : undefined}>
          {students.length - handedIn} not handed in
        </Pill>
        <Pill>{graded} graded</Pill>
      </p>
      {d.instructions && <p>{d.instructions}</p>}
      {d.attachmentRef && <p className="muted">Attachment: {d.attachmentRef}</p>}
      <HomeworkRows homeworkId={d.id} maxMarks={d.maxMarks} students={students} />
    </div>
  );
}
