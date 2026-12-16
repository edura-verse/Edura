import Link from 'next/link';
import { requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { StudentImporter } from './student-importer';

export const metadata = { title: 'Import students' };

export default async function ImportPage() {
  await requirePermission('people:manage');
  return (
    <div className="stack narrow-wide">
      <div className="page-head">
        <p>
          <Link href="/students/tools">← Import, export and bulk actions</Link>
        </p>
      </div>
      <PageHead
        title="Import students"
        sub="Added exactly like the Add student form: each student waits for payment approval and gets a temporary password."
      />
      <StudentImporter />
    </div>
  );
}
