import Link from 'next/link';
import { apiGet, can, forbiddenUnless, requireSession } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import type { Template } from '../../template-grid';
import { type Design, IssueForm } from './issue-form';

export const metadata = { title: 'Issue certificates' };

/** `?classId=…&top3=a,b,c` (from the class leaderboard) prefills 1st/2nd/3rd Position. */
export default async function IssuePage({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; top3?: string }>;
}) {
  const session = await requireSession();
  forbiddenUnless(can(session, 'results:enter') || can(session, 'results:manage'));
  const q = await searchParams;
  const [classes, templates, designs, settings] = await Promise.all([
    apiGet<{ id: string; name: string }[]>('/results/leaderboard/classes'),
    apiGet<Template[]>('/certificates/templates'),
    apiGet<Design[]>('/certificates/designs'),
    apiGet<{ defaultTemplate: string }>('/certificates/settings'),
  ]);
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/results/certificates">← Certificates</Link>
        </p>
      </div>
      <PageHead
        title="Issue certificates"
        sub="Pick a look, the students and the wording. Each student gets their own certificate."
      />
      {(classes ?? []).length === 0 ? (
        <p className="empty-state card">
          You have no classes this year, so there is nobody to issue certificates to.
        </p>
      ) : (
        <IssueForm
          classes={classes ?? []}
          templates={templates ?? []}
          designs={designs ?? []}
          defaultTemplate={settings?.defaultTemplate ?? templates?.[0]?.key ?? ''}
          classId={q.classId}
          top3={q.top3?.split(',').filter(Boolean).slice(0, 3)}
        />
      )}
    </div>
  );
}
