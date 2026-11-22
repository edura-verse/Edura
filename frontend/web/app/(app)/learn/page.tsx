import Link from 'next/link';
import type { Profile } from '../../../lib/learning';
import { apiGet, requireStudent } from '../../../lib/session';
import { PageHead } from '../ui';
import { LearningHome } from './learning-home';

export const metadata = { title: 'My learning' };

export default async function LearnPage() {
  const session = await requireStudent();
  const p = await apiGet<Profile>('/learning/me');
  return (
    <div className="stack">
      <PageHead
        title={`Hello, ${session.displayName.split(' ')[0]}`}
        sub="Your lessons, quizzes, awards and what to revise."
        actions={
          <>
            <Link className="btn secondary" href="/quizzes">
              My quizzes
            </Link>
            <Link className="btn secondary" href="/learn/pathways">
              My pathways
            </Link>
            <Link className="btn secondary" href="/learn/leaderboard">
              Leaderboard
            </Link>
          </>
        }
      />
      {p ? (
        <LearningHome p={p} own />
      ) : (
        <p className="empty-state card">Your learning page is not available yet.</p>
      )}
    </div>
  );
}
