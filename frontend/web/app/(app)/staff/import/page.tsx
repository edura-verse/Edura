import Link from 'next/link';
import { requirePermission } from '../../../../lib/session';
import { Importer } from '../../students/import/importer';
import { PageHead } from '../../ui';

export const metadata = { title: 'Import staff' };

export default async function ImportStaffPage() {
  await requirePermission('people:manage');
  return (
    <div className="stack narrow-wide">
      <div className="page-head">
        <p>
          <Link href="/students/tools">← Import, export and bulk actions</Link>
        </p>
      </div>
      <PageHead
        title="Import staff"
        sub="Added exactly like the Add teacher form: each person can sign in straight away with a temporary password."
      />
      <Importer kind="staff" />
    </div>
  );
}
