import Link from 'next/link';
import { notFound } from 'next/navigation';
import { hintProps } from '../../../../../lib/hints';
import type { Profile } from '../../../../../lib/learning';
import { apiGet, can, forbiddenUnless, requireSession } from '../../../../../lib/session';
import { LearningHome } from '../../../learn/learning-home';
import { PageHead } from '../../../ui';

export const metadata = { title: 'View as student' };

/** What the student sees on their learning page, read-only, for staff who may view that student. */
export default async function PreviewPage({ params }: { params: Promise<{ userId: string }> }) {
  const session = await requireSession();
  forbiddenUnless(can(session, 'people:read') || can(session, 'assessments:read'));
  const { userId } = await params;
  const p = await apiGet<Profile>(`/learning/students/${userId}`);
  if (!p) notFound();
  return (
    <div className="stack">
      <p className="notice" role="note">
        <span>
          <strong>Preview.</strong> This is how {p.student.name}’s learning page looks to them. You
          cannot change anything from here.
        </span>
        <Link
          className="btn small secondary"
          href={`/students/${userId}`}
          {...hintProps('common.back')}
        >
          Back to the student
        </Link>
      </p>
      <PageHead title={p.student.name} sub="Learning page" />
      <LearningHome p={p} own={false} />
    </div>
  );
}
