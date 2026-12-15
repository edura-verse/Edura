import Link from 'next/link';
import { requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { StudentImportReview } from '../student-importer';

export const metadata = { title: 'Import students' };

export default async function ImportReviewPage() {
  await requirePermission('people:manage');
  return (
    <div className="stack narrow-wide">
      <Link className="back-link" href="/students/import">
        ← Upload another file
      </Link>
      <PageHead
        title="Check the students"
        sub="Look over what was read from your file, check it, then add everyone."
      />
      <StudentImportReview />
    </div>
  );
}
