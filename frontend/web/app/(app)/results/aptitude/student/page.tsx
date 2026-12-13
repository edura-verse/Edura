import Link from 'next/link';
import { redirect } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { Card, opts, PageHead } from '../../../ui';

export const metadata = { title: 'Aptitude Ratings' };

/** Aptitude Ratings, step 2: one student's rating for each skill this term. */
export default async function StudentRatings({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  const s = await requirePermission('results:read');
  const { classId, studentUserId } = await searchParams;
  if (!classId || !studentUserId) redirect('/results/aptitude');
  const [sessions, cls] = await Promise.all([
    apiGet<{ terms: { id: string; isCurrent: boolean }[] }[]>('/academics/sessions'),
    apiGet<{ students: { userId: string; name: string }[] }>(`/academics/classes/${classId}`),
  ]);
  const term = (sessions ?? []).flatMap((x) => x.terms).find((t) => t.isCurrent);
  const ratings = term
    ? await apiGet<
        {
          skillId: string;
          name: string;
          rating: number | null;
          maxRating: number;
          comment: string | null;
        }[]
      >(`/results/ratings?studentUserId=${studentUserId}&termId=${term.id}`)
    : null;
  const student = cls?.students.find((x) => x.userId === studentUserId);
  return (
    <div className="stack">
      <Link
        className="back-link"
        href={`/results/aptitude?classId=${classId}&studentUserId=${studentUserId}`}
      >
        ← Back to Aptitude Ratings
      </Link>
      <PageHead title={student?.name ?? 'Aptitude Ratings'} sub="Ratings for the current term." />
      {!term && <p className="notice">Set a current term first (Academic Periods).</p>}
      {ratings && ratings.length === 0 && (
        <p className="empty-state card">No skills defined yet.</p>
      )}
      {ratings && term && can(s, 'results:enter') && (
        <div className="stack-sm">
          {ratings.map((r) => (
            <Card key={r.skillId} title={`${r.name} (currently ${r.rating ?? 'not rated'})`}>
              <DataForm
                inline
                method="PUT"
                endpoint="/results/ratings"
                submit="Save"
                reset={false}
                extra={{ skillId: r.skillId, studentUserId, termId: term.id }}
                fields={[
                  {
                    name: 'rating',
                    label: `Rating (1-${r.maxRating})`,
                    type: 'select',
                    numeric: true,
                    required: true,
                    defaultValue: r.rating?.toString() ?? '',
                    options: opts(
                      Array.from({ length: r.maxRating }, (_, i) => i + 1),
                      (n) => String(n),
                      (n) => String(n),
                    ),
                  },
                  {
                    name: 'comment',
                    label: 'Comment',
                    defaultValue: r.comment ?? '',
                    maxLength: 300,
                  },
                ]}
              />
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
