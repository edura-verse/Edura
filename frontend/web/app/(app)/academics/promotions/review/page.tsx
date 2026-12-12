import Link from 'next/link';
import { redirect } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { PromotionForm } from '../form';

export const metadata = { title: 'Review students' };

type Cls = { id: string; name: string; sectionName: string; students: number };
type Sp = { classId?: string; from?: string; to?: string };

/** Class by class, step 2: a decision for each student of the chosen class. */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<Sp> }) {
  await requirePermission('academics:manage');
  const { classId, from, to } = await searchParams;
  if (!classId || !from || !to) redirect('/academics/promotions');
  const [sessions, fromClasses, toClasses, cands] = await Promise.all([
    apiGet<{ id: string; name: string }[]>('/academics/sessions'),
    apiGet<Cls[]>(`/academics/classes?sessionId=${from}`),
    apiGet<Cls[]>(`/academics/classes?sessionId=${to}`),
    apiGet<
      {
        userId: string;
        name: string;
        rollNo: string | null;
        attendancePercent: number | null;
        holdBack: boolean;
      }[]
    >(`/promotions/candidates?classId=${classId}&sessionId=${from}`),
  ]);
  const year = (id: string) => sessions?.find((s) => s.id === id)?.name ?? '';
  const cls = fromClasses?.find((c) => c.id === classId);
  return (
    <div className="stack">
      <Link
        className="back-link"
        href={`/academics/promotions?from=${from}&to=${to}&classId=${classId}`}
      >
        ← Back to Promotions
      </Link>
      <PageHead
        title={cls ? `Review ${cls.name} · ${cls.sectionName}` : 'Review students'}
        sub={`From ${year(from)} to ${year(to)}. Decide for each student; anyone left on "Decide later" stays where they are.`}
      />
      {toClasses && toClasses.length === 0 && (
        <p className="notice">
          The year you are promoting into has no classes yet. Open Classes &amp; Year Groups, choose
          that year and copy the structure from last year first.
        </p>
      )}
      <PromotionForm
        fromSessionId={from}
        toSessionId={to}
        fromClassId={classId}
        candidates={cands ?? []}
        nextClasses={toClasses ?? []}
        sameYearClasses={fromClasses ?? []}
      />
    </div>
  );
}
