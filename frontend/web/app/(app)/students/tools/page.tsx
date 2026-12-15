import Link from 'next/link';
import { hintProps } from '../../../../lib/hints';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DownloadButton } from '../../download-button';
import { PageHead } from '../../ui';
import { BulkArchive, type Person } from './bulk-archive';

export const metadata = { title: 'Import, export and bulk actions' };

export default async function ToolsPage() {
  await requirePermission('people:manage');
  const [active, archived] = await Promise.all([
    apiGet<Person[]>('/people/students').then((r) => r ?? []),
    apiGet<Person[]>('/people/students?archived=true').then((r) => r ?? []),
  ]);
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/students">← Students</Link>
        </p>
      </div>
      <PageHead title="Import, export and bulk actions" />
      <div className="grid-2">
        <section className="card">
          <header className="card-head">
            <h2>Export to Excel</h2>
          </header>
          <div className="card-body stack-sm">
            <p className="muted">Download a spreadsheet (.xlsx) of your students or staff.</p>
            <div className="row">
              <DownloadButton
                path="/student-tools/export/students.xlsx"
                name="students.xlsx"
                hint="students.export.students"
              >
                Students
              </DownloadButton>
              <DownloadButton
                path="/student-tools/export/staff.xlsx"
                name="staff.xlsx"
                hint="students.export.staff"
              >
                Staff
              </DownloadButton>
            </div>
          </div>
        </section>
        <section className="card">
          <header className="card-head">
            <h2>Import students or staff</h2>
          </header>
          <div className="card-body stack-sm">
            <p className="muted">
              Add many people from the list you already have, as a PDF or a CSV file, whatever its
              columns are called. Every row is checked first and you see exactly what is wrong
              before anything is added.
            </p>
            <div className="row">
              <Link className="btn" href="/students/import" {...hintProps('students.import')}>
                Import students
              </Link>
              <Link className="btn secondary" href="/staff/import" {...hintProps('staff.import')}>
                Import staff
              </Link>
            </div>
          </div>
        </section>
      </div>
      <BulkArchive active={active} archived={archived} />
    </div>
  );
}
