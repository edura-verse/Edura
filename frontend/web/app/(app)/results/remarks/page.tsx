import { apiClasses, apiGet, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { StudentPicker } from '../student-picker';

export const metadata = { title: 'Teacher Remarks' };

export default async function Remarks({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  await requirePermission('results:read');
  const sp = await searchParams;
  const classes = await apiClasses();
  const cls = sp.classId
    ? await apiGet<{ students: { userId: string; name: string }[] }>(
        `/academics/classes/${sp.classId}`,
      )
    : null;
  return (
    <div className="stack">
      <PageHead
        title="Teacher Remarks"
        sub="Write about a student's work, behaviour, participation and progress. Pick a reusable comment from the Comment Bank if you like."
      />
      <StudentPicker
        action="/results/remarks/student"
        classes={classes ?? []}
        classId={sp.classId}
        studentUserId={sp.studentUserId}
        students={cls?.students}
      />
    </div>
  );
}
