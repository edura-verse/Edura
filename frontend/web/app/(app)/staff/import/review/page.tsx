import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ImportReview } from '../../../students/import/importer';
import { PageHead } from '../../../ui';

export const metadata = { title: 'Import staff' };

export default async function ImportStaffReviewPage() {
  await requirePermission('people:manage');
  // Custom roles (needs roles:read; without it only the standard roles are offered).
  const roles = await apiGet<{ key: string; name: string; isSystem: boolean }[]>('/roles');
  return (
    <div className="stack narrow-wide">
      <Link className="back-link" href="/staff/import">
        ← Upload another file
      </Link>
      <PageHead
        title="Check the staff"
        sub="Look over what was read from your file, check it, then add everyone."
      />
      <ImportReview kind="staff" customRoles={(roles ?? []).filter((r) => !r.isSystem)} />
    </div>
  );
}
