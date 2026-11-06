import { requirePermission } from '../../../../lib/session';
import { AddTeacherForm } from './add-teacher-form';

export const metadata = { title: 'Add teacher' };

export default async function NewTeacherPage() {
  await requirePermission('people:manage');
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Add teacher</h1>
        <p>Teachers are free and can sign in straight away.</p>
      </div>
      <AddTeacherForm />
    </div>
  );
}
