import { requirePermission } from '../../../../lib/session';
import { AddStudentForm } from './add-student-form';

export const metadata = { title: 'Add student' };

export default async function NewStudentPage() {
  const session = await requirePermission('people:manage');
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Add student</h1>
        <p>Add the student and their guardian together.</p>
      </div>
      <AddStudentForm
        schoolCode={session.institutionSlug ?? ''}
        campuses={session.orgLevel ? session.campuses : []}
      />
    </div>
  );
}
