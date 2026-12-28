import Link from 'next/link';
import { hintProps } from '../../../../lib/hints';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { BulkArchive, type Person } from './bulk-archive';
import { SignInSheet } from './sign-in-sheet';

export const metadata = { title: 'Import, export and bulk actions' };

export default async function ToolsPage() {
  const session = await requirePermission('people:manage');
  const [active, archived] = await Promise.all([
    apiGet<(Person & { className: string | null; sectionName: string | null; campusId: string })[]>(
      '/people/students',
    ).then((r) => r ?? []),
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
      <SignInSheet
        schoolCode={session.institutionSlug ?? ''}
        students={active.map((r) => ({
          userId: r.userId,
          group: [
            r.className ? [r.className, r.sectionName].filter(Boolean).join(' · ') : null,
            session.campuses.length > 1
              ? session.campuses.find((c) => c.id === r.campusId)?.name
              : null,
          ]
            .filter(Boolean)
            .join(' · '),
        }))}
      />
      <div className="grid-2 no-print">
        <section className="card">
          <header className="card-head">
            <h2>Export to Excel</h2>
          </header>
          <div className="card-body stack-sm">
            <p className="muted">Download a spreadsheet (.xlsx) of your students or staff.</p>
            <div className="row">
              <a
                className="btn secondary"
                href="/api/student-tools/export/students.xlsx"
                download
                {...hintProps('students.export.students')}
              >
                Students
              </a>
              <a
                className="btn secondary"
                href="/api/student-tools/export/staff.xlsx"
                download
                {...hintProps('students.export.staff')}
              >
                Staff
              </a>
            </div>
          </div>
        </section>
        <section className="card">
          <header className="card-head">
            <h2>Import students or staff</h2>
          </header>
          <div className="card-body stack-sm">
            <p className="muted">
              Add many people from the list you already have, as an Excel, CSV or PDF file, whatever
              its columns are called. Every row is checked first and you see exactly what is wrong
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
      <div className="no-print">
        <BulkArchive active={active} archived={archived} />
      </div>
    </div>
  );
}
