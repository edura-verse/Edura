import { apiGet, requirePermission } from '../../../../lib/session';
import { AddStudentForm } from './add-student-form';

export const metadata = { title: 'Add student' };

export default async function NewStudentPage() {
  const session = await requirePermission('people:manage');
  // Classes per academic year, for the class + roll no. fields (current year first).
  const years = (
    (await apiGet<{ id: string; name: string; isCurrent: boolean }[]>('/academics/sessions')) ?? []
  ).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  const classes = await Promise.all(
    years.map(
      async (y) =>
        (await apiGet<{ id: string; name: string; sectionName: string }[]>(
          `/academics/classes?sessionId=${y.id}`,
        )) ?? [],
    ),
  );
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Add student</h1>
        <p>Add the student, their class and roll no., and their guardian together.</p>
      </div>
      <AddStudentForm
        schoolCode={session.institutionSlug ?? ''}
        campuses={session.orgLevel ? session.campuses : []}
        years={years.map((y, i) => ({ ...y, classes: classes[i] ?? [] }))}
      />
    </div>
  );
}
