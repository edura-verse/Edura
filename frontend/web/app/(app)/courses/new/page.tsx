import { apiGet, requirePermission } from '../../../../lib/session';
import { CourseForm } from './course-form';

export const metadata = { title: 'New course' };

export default async function NewCoursePage({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string }>;
}) {
  const { classId } = await searchParams;
  await requirePermission('courses:manage');
  // classes of the current academic year
  const classes =
    await apiGet<{ id: string; name: string; sectionName: string; campusId: string }[]>(
      '/academics/classes',
    );
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>New course</h1>
        <p>
          What a class studies, such as Mathematics for Class 6. Exams and report cards list it by
          its name. You can add its students afterwards.
        </p>
      </div>
      <CourseForm classes={classes ?? []} classId={classId} />
    </div>
  );
}
