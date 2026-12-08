import type { Profile } from '../../../lib/learning';
import { apiGet, forbiddenUnless, requireSession } from '../../../lib/session';
import { LearningHome } from '../learn/learning-home';
import { ClassBoard, type MyBoard } from '../results/leaderboard/class-board';
import { PageHead } from '../ui';

export const metadata = { title: 'My children’s progress' };

interface Child extends Profile {
  recentQuizzes: {
    title: string;
    course: string;
    percent: number;
    teacherFeedback: string | null;
  }[];
}

export default async function FamilyPage() {
  const session = await requireSession();
  forbiddenUnless(session.roles.includes('guardian'));
  const kids = (await apiGet<Child[]>('/learning/children')) ?? [];
  const boards = await Promise.all(
    kids.map((k) => apiGet<MyBoard>(`/results/leaderboard/mine?studentId=${k.student.id}`)),
  );
  return (
    <div className="stack">
      <PageHead
        title="My children’s progress"
        sub="Lessons, points, streaks, skills and recent quiz results for each child linked to you."
      />
      {kids.length === 0 && (
        <p className="empty-state card">No children are linked to your account yet.</p>
      )}
      {kids.map((k, i) => (
        <section key={k.student.id} className="stack">
          <h2>{k.student.name}</h2>
          <LearningHome p={k} own={false} />
          <ClassBoard b={boards[i] ?? null} child={k.student.name} />
          <div className="card">
            <header className="card-head">
              <h2>Recent quiz results</h2>
            </header>
            <ul className="plain-list card-body stack-sm">
              {k.recentQuizzes.length === 0 && (
                <li className="muted">No published quiz results yet.</li>
              )}
              {k.recentQuizzes.map((r) => (
                <li key={`${r.title}${r.course}`}>
                  <strong>{r.title}</strong> · {r.course}: {r.percent}%
                  {r.teacherFeedback && (
                    <small className="block muted">Teacher: {r.teacherFeedback}</small>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ))}
    </div>
  );
}
