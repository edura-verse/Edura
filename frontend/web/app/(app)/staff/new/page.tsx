import { apiGet, can, requirePermission } from '../../../../lib/session';
import type { Def } from '../../custom-values';
import { AddTeacherForm } from './add-teacher-form';

export const metadata = { title: 'Add teacher' };

export default async function NewTeacherPage() {
  const s = await requirePermission('people:manage');
  // Custom roles (needs roles:read; without it only the standard roles are offered).
  const [roles, defs, subjects] = await Promise.all([
    apiGet<{ key: string; name: string; isSystem: boolean }[]>('/roles'),
    apiGet<Def[]>('/custom-fields?audience=staff'),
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
      <AddTeacherForm
        customRoles={custom}
        subjects={subjects ?? []}
        fields={defs ?? []}
        code={s.institutionSlug ?? ''}
      />
    </div>
  );
}
