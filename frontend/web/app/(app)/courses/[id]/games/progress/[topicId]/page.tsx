import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../../../lib/session';
import { PageHead, Pill } from '../../../../../ui';

export const metadata = { title: 'Game progress' };

interface Progress {
  levels: number;
  students: {
    userId: string;
    name: string;
    cleared: number;
    weak: string[];
    quizAttempts: number;
    bestPercent: number | null;
    latestPercent: number | null;
    mastered: boolean;
  }[];
}

export default async function GameProgressPage({
  params,
}: {
  params: Promise<{ id: string; topicId: string }>;
}) {
  await requirePermission('games:manage');
  const { id, topicId } = await params;
  const p = await apiGet<Progress>(`/games/topics/${topicId}/progress`);
  if (!p) notFound();
  return (
    <div className="stack">
      <p>
        <Link href={`/courses/${id}/games`}>← Games</Link>
      </p>
      <PageHead
        title="Student progress"
        sub="Levels cleared, quiz scores, and the levels each student was sent back to practise."
      />
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Levels cleared</th>
                <th>Quiz tries</th>
                <th>Best / latest</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {p.students.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No students in this course.
                  </td>
                </tr>
              )}
              {p.students.map((s) => (
                <tr key={s.userId}>
                  <td>{s.name}</td>
                  <td>
                    {s.cleared} of {p.levels}
                  </td>
                  <td>{s.quizAttempts}</td>
                  <td>
                    {s.bestPercent ?? '—'}
                    {s.bestPercent !== null ? '%' : ''} / {s.latestPercent ?? '—'}
                    {s.latestPercent !== null ? '%' : ''}
                  </td>
                  <td>
                    {s.mastered ? (
                      <Pill tone="ok">Mastered</Pill>
                    ) : s.weak.length ? (
                      <Pill tone="warn">Practising: {s.weak.join(', ')}</Pill>
                    ) : (
                      <Pill>{s.cleared ? 'Playing' : 'Not started'}</Pill>
                    )}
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
