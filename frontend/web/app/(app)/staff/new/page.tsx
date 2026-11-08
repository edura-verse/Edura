import { apiGet, requirePermission } from '../../../../lib/session';
import { AddTeacherForm } from './add-teacher-form';

export const metadata = { title: 'Add teacher' };

export default async function NewTeacherPage() {
  const session = await requirePermission('people:manage');
  // Custom roles (needs roles:read; without it only the standard roles are offered).
  const custom = (
    (await apiGet<{ key: string; name: string; isSystem: boolean }[]>('/roles')) ?? []
  ).filter((r) => !r.isSystem);
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Add teacher</h1>
        <p>Teachers are free and can sign in straight away.</p>
      </div>
      <AddTeacherForm customRoles={custom} campuses={session.orgLevel ? session.campuses : []} />
    </div>
  );
}
