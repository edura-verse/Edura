import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, hasFeature, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { MarksGrid } from './marks-grid';

export const metadata = { title: 'Marks' };

interface Detail {
  id: string;
  title: string;
  kind: string;
  totalMarks: number;
  published: boolean;
  course: { id: string; name: string };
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
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/assessments">← All assessments</Link>
        </p>
        <h1>{a.title}</h1>
        <p>
          {a.course.name} · out of {a.totalMarks} ·{' '}
          <span className={a.published ? 'status ok' : 'status warn'}>
            {a.published ? 'Published' : 'Draft'}
          </span>
        </p>
      </div>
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
      {!online && (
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
