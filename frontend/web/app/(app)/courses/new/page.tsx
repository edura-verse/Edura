import { apiGet, requirePermission } from '../../../../lib/session';
import { CourseForm } from './course-form';

export const metadata = { title: 'New course' };

export default async function NewCoursePage() {
  await requirePermission('courses:manage');
  const staff =
    (await apiGet<{ userId: string; name: string; role: string }[]>('/people/staff')) ?? [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>New course</h1>
        <p>A class or subject. You can add its students afterwards.</p>
      </div>
      <CourseForm teachers={staff.map((s) => ({ userId: s.userId, name: s.name }))} />
    </div>
  );
}
