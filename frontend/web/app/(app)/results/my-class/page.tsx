import Link from 'next/link';
import { apiGet, forbiddenUnless, isFamily, requireSession } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { ClassBoard, type MyBoard } from '../leaderboard/class-board';

export const metadata = { title: 'My class rank' };

type Board = MyBoard & { terms: { id: string; name: string }[]; period: { termId: string | null } };

/** Where a student (or each linked child) stands in their class. On every plan, unlike Leaderboard. */
export default async function MyClass({
  searchParams,
}: {
  searchParams: Promise<{ termId?: string }>;
}) {
  const session = await requireSession();
  forbiddenUnless(isFamily(session));
  const { termId } = await searchParams;
  const q = termId && /^[0-9a-f-]{36}$|^year$/.test(termId) ? `termId=${termId}` : '';
  const guardian = session.roles.includes('guardian');
  const kids = guardian
    ? ((await apiGet<{ userId: string; name: string }[]>('/me/students')) ?? [])
    : [];
  const boards = guardian
    ? await Promise.all(
        kids.map((k) =>
          apiGet<Board | null>(`/results/leaderboard/mine?studentId=${k.userId}&${q}`),
        ),
      )
    : [await apiGet<Board | null>(`/results/leaderboard/mine?${q}`)];
  const terms = boards.find((b) => b?.terms.length)?.terms ?? [];
  const current = boards.find(Boolean)?.period.termId ?? null;
  const pick = (id: string | null, label: string, on: boolean) => (
    <Link
      key={label}
      className={on ? 'btn small' : 'btn small secondary'}
      href={id ? `/results/my-class?termId=${id}` : '/results/my-class'}
    >
      {label}
    </Link>
  );
  return (
    <div className="stack narrow-page">
      <PageHead
        title={guardian ? 'Class rank' : 'My class rank'}
        sub="From exams, tests, quizzes, attendance, homework and behaviour. The top 10 of the class are shown."
      />
      {terms.length > 0 && (
        <div className="row">
          {terms.map((t) => pick(t.id, t.name, termId !== 'year' && current === t.id))}
          {pick('year', 'Whole year', termId === 'year' || (!termId && !current))}
        </div>
      )}
      {guardian ? (
        kids.length === 0 ? (
          <p className="empty-state card">No children are linked to your account yet.</p>
        ) : (
          kids.map((k, i) => (
            <section key={k.userId} className="stack">
              <h2>{k.name}</h2>
              <ClassBoard b={boards[i] ?? null} child={k.name} />
            </section>
          ))
        )
      ) : (
        <ClassBoard b={boards[0] ?? null} />
      )}
    </div>
  );
}
