import Link from 'next/link';
import { redirect } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { type Preview, RolloverConfirm } from '../year-end';

export const metadata = { title: 'Promote all classes' };

/** "Promote all classes", step 2: the preview of the chosen year, then confirm. */
export default async function YearEndPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  await requirePermission('academics:manage');
  const { from } = await searchParams;
  if (!from) redirect('/academics/promotions');
  const preview = await apiGet<Preview>(`/promotions/rollover/preview?fromSessionId=${from}`);
  return (
    <div className="stack">
      <Link className="back-link" href="/academics/promotions">
        ← Back to Promotions
      </Link>
      <PageHead
        title="Promote all classes"
        sub="Check where each class goes, then confirm. Students marked Hold back repeat their class."
      />
      {preview ? (
        <RolloverConfirm from={from} preview={preview} />
      ) : (
        <p role="alert" className="alert">
          Could not load the preview for that year. Go back and choose it again.
        </p>
      )}
    </div>
  );
}
