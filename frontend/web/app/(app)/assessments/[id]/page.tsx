import Link from 'next/link';
import { notFound } from 'next/navigation';
import { courseClass } from '../../../../lib/format';
import { apiGet, can, hasFeature, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { MarksGrid } from './marks-grid';
import { Roster } from './roster';

export const metadata = { title: 'Marks' };

interface Detail {
  id: string;
  title: string;
  kind: string;
  totalMarks: number;
  dueOn: string | null;
  published: boolean;
  course: { id: string; name: string };
  class: { id: string; name: string; sectionName: string | null } | null;
  classStudentsNotInCourse: string[];
  students: { studentUserId: string; name: string; marks: number | null; remarks: string | null }[];
}

export default async function AssessmentPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('assessments:read');
  const a = await apiGet<Detail>(`/assessments/${(await params).id}`);
  if (!a) notFound();
  const canManage = can(session, 'assessments:manage');
  // Online quizzes belong to the learning platform (Enterprise); on other plans marks are typed in.
  const quizKind = (a.kind === 'quiz' || a.kind === 'test') && hasFeature(session, 'learning');
  const quiz = quizKind
    ? await apiGet<{ quiz: { status: string; attempts: number } | null }>(
        `/quizzes/by-assessment/${a.id}`,
      )
    : null;
  const online = quiz?.quiz ?? null;
  const className = courseClass({
    className: a.class?.name,
    sectionName: a.class?.sectionName,
  });
  return (
    <div className="stack">
      <p>
        <Link href="/assessments">← All assessments</Link>
      </p>
      <div className="page-head-row">
        <div className="page-head">
          <h1>{a.title}</h1>
          <p>
            {a.course.name} · {className || 'No class'} · out of {a.totalMarks} ·{' '}
            <span className={a.published ? 'status ok' : 'status warn'}>
              {a.published ? 'Published' : 'Draft'}
            </span>
          </p>
          {canManage && a.published && (
            <p className="muted">
              Published results are a record, so this assessment can no longer be edited or deleted.
            </p>
          )}
        </div>
        {canManage && !a.published && (
          <div className="row">
            <ModalButton
              label="Edit"
              title="Edit assessment"
              icon={null}
              className="btn secondary small"
            >
              <DataForm
                endpoint={`/assessments/${a.id}`}
                method="PATCH"
                submit="Save changes"
                reset={false}
                fields={[
                  {
                    name: 'title',
                    label: 'Title',
                    required: true,
                    maxLength: 120,
                    defaultValue: a.title,
                  },
                  // The questions of an online quiz set its total.
                  ...(online
                    ? []
                    : [
                        {
                          name: 'totalMarks',
                          label: 'Total marks',
                          type: 'number' as const,
                          required: true,
                          min: 1,
                          max: 10000,
                          defaultValue: a.totalMarks,
                        },
                      ]),
                  {
                    name: 'dueOn',
                    label: 'Due or held on',
                    type: 'date',
                    defaultValue: a.dueOn ?? '',
                  },
                ]}
              />
            </ModalButton>
            <ActionButton
              label="Delete"
              tone="danger"
              method="DELETE"
              endpoint={`/assessments/${a.id}`}
              confirm={`Delete ${a.title}? Its marks and any online quiz are deleted too. This cannot be undone.`}
              redirectTo="/assessments"
            />
          </div>
        )}
      </div>
      <Roster
        courseId={a.course.id}
        classId={a.class?.id ?? null}
        className={className}
        missing={a.classStudentsNotInCourse}
        count={a.students.length}
        canAdd={can(session, 'courses:manage')}
      />
      {quizKind && (
        <section className="card">
          <header className="card-head">
            <h2>Online quiz</h2>
          </header>
          <div className="card-body stack-sm">
            {online ? (
              <>
                <p className="muted">
                  {online.status === 'live'
                    ? 'Open to students.'
                    : online.status === 'closed'
                      ? 'Closed.'
                      : 'Draft, not yet open to students.'}{' '}
                  {online.attempts} attempt{online.attempts === 1 ? '' : 's'} so far.
                </p>
                <div className="row">
                  {canManage && (
                    <Link className="btn secondary" href={`/assessments/${a.id}/quiz`}>
                      {a.published ? 'View quiz' : 'Edit quiz'}
                    </Link>
                  )}
                  <Link className="btn secondary" href={`/assessments/${a.id}/attempts`}>
                    Attempts and marking
                  </Link>
                  <Link className="btn secondary" href={`/assessments/${a.id}/analytics`}>
                    Analytics
                  </Link>
                  {canManage && !a.published && (
                    <ActionButton
                      label="Publish results to students"
                      endpoint={`/assessments/${a.id}/publish`}
                      confirm="Students and guardians will see the marks. Publish?"
                    />
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="muted">
                  Students can take this online: you write the questions, they answer on their own
                  device, and most question types are marked for you.
                </p>
                {canManage && (
                  <div className="row">
                    <Link className="btn" href={`/assessments/${a.id}/quiz`}>
                      Make this an online quiz
                    </Link>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
      {!online && a.students.length > 0 && (
        <MarksGrid
          id={a.id}
          total={a.totalMarks}
          published={a.published}
          students={a.students}
          canManage={canManage}
        />
      )}
    </div>
  );
}
