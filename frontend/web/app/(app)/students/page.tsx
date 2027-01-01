import Link from 'next/link';
import { hintProps } from '../../../lib/hints';
import { apiGet, requirePermission } from '../../../lib/session';
import { Icon } from '../../icons';
import { type StudentRow, StudentsTable } from './students-table';

export const metadata = { title: 'Students' };

export default async function StudentsPage() {
  const session = await requirePermission('people:read');
  const rows = (await apiGet<StudentRow[]>('/people/students')) ?? [];
  const canManage = session.permissions.includes('people:manage');
  const active = rows.filter((r) => r.status === 'active').length;
  const trial = canManage
    ? await apiGet<{ left: number | null; limit: number }>('/quotes/trial')
    : null;
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Students</h1>
          <p>
            Every student and the guardian linked to them.
            {typeof trial?.left === 'number' &&
              ` Free trial: ${trial.left} of ${trial.limit} student places left.`}
          </p>
        </div>
        <div className="row">
          {canManage && (
            <Link
              className="btn secondary"
              href="/students/import"
              {...hintProps('students.import')}
            >
              Import students
            </Link>
          )}
          {canManage && (
            <Link className="btn secondary" href="/students/tools" {...hintProps('students.tools')}>
              Import, export, bulk
            </Link>
          )}
          {canManage && (
            <Link className="btn" href="/store" {...hintProps('students.enrol')}>
              <Icon name="plus" size={18} />
              Enrol students
            </Link>
          )}
        </div>
      </div>
      <dl className="stats">
        <div className="stat">
          <span className="stat-icon teal">
            <Icon name="students" />
          </span>
          <dt>Total students</dt>
          <dd>{rows.length}</dd>
        </div>
        <div className="stat">
          <span className="stat-icon green">
            <Icon name="check" />
          </span>
          <dt>Active</dt>
          <dd>{active}</dd>
        </div>
        <div className="stat">
          <span className="stat-icon yellow">
            <Icon name="fees" />
          </span>
          <dt>Pending payment</dt>
          <dd>{rows.length - active}</dd>
        </div>
      </dl>
      <StudentsTable rows={rows} canManage={canManage} campuses={session.campuses} />
    </div>
  );
}
