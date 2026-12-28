import Link from 'next/link';
import { apiGet, requirePermission } from '../../../lib/session';
import { Icon } from '../../icons';
import { type StaffRow, StaffTable } from './staff-table';

export const metadata = { title: 'Staff' };

export default async function StaffPage() {
  const session = await requirePermission('people:read');
  const rows = (await apiGet<StaffRow[]>('/people/staff')) ?? [];
  const canManage = session.permissions.includes('people:manage');
  const teachers = rows.filter((r) => r.isTeacher).length;
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Staff</h1>
          <p>Teachers and administrators of your institution.</p>
        </div>
        {canManage && (
          <div className="row">
            <Link className="btn secondary" href="/staff/import">
              Import staff
            </Link>
            <Link className="btn" href="/staff/new">
              <Icon name="plus" size={18} />
              Add teacher
            </Link>
          </div>
        )}
      </div>
      <dl className="stats">
        <div className="stat">
          <span className="stat-icon red">
            <Icon name="staff" />
          </span>
          <dt>Teachers</dt>
          <dd>{teachers}</dd>
        </div>
        <div className="stat">
          <span className="stat-icon blue">
            <Icon name="building" />
          </span>
          <dt>Administrators</dt>
          <dd>{rows.length - teachers}</dd>
        </div>
      </dl>
      <StaffTable
        rows={rows}
        canManage={canManage}
        campuses={session.campuses}
        switchFor={session.permissions.includes('members:manage') ? session.userId : undefined}
      />
    </div>
  );
}
