import { apiGet, can, requirePermission } from '../../../../lib/session';
import { AddTeacherForm } from './add-teacher-form';

export const metadata = { title: 'Add teacher' };

export default async function NewTeacherPage() {
  const s = await requirePermission('people:manage');
  // Custom roles (needs roles:read; without it only the standard roles are offered).
  const [roles, subjects] = await Promise.all([
    apiGet<{ key: string; name: string; isSystem: boolean }[]>('/roles'),
    can(s, 'academics:read')
      ? apiGet<{ id: string; name: string; code: string | null }[]>('/academics/subjects')
      : Promise.resolve(null),
  ]);
  const custom = (roles ?? []).filter((r) => !r.isSystem);
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Add teacher</h1>
        <p>
          Teachers are free and can sign in straight away. Everything here can be changed later from
          their staff page.
        </p>
      </div>
      <AddTeacherForm customRoles={custom} subjects={subjects ?? []} />
    </div>
  );
}
