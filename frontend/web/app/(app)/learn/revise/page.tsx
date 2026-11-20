import Link from 'next/link';
import { apiGet, requireStudent } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type Due, Reviser } from './reviser';

export const metadata = { title: 'Revision' };

export default async function RevisePage() {
  await requireStudent();
  const due = (await apiGet<Due[]>('/learning/revise')) ?? [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/learn">← My learning</Link>
        </p>
      </div>
      <PageHead
        title="Revision"
        sub="Questions from your published quizzes, brought back just before you would forget them."
      />
      {due.length === 0 ? (
        <p className="empty-state card">
          Nothing to revise right now. Come back tomorrow, or take a quiz.
        </p>
      ) : (
        <Reviser items={due} />
      )}
    </div>
  );
}
