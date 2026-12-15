import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead, Table } from '../../ui';
import { StudentPicker } from '../student-picker';

export const metadata = { title: 'Aptitude Ratings' };

export default async function Aptitude({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  const s = await requirePermission('results:read');
  const sp = await searchParams;
  const [skills, classes] = await Promise.all([
    apiGet<{ id: string; name: string; maxRating: number }[]>('/results/skills'),
    apiClasses(),
  ]);
  const cls = sp.classId
    ? await apiGet<{ students: { userId: string; name: string }[] }>(
        `/academics/classes/${sp.classId}`,
      )
    : null;
  return (
    <div className="stack">
      <PageHead
        title="Aptitude Ratings"
        sub="Rate students on skills such as teamwork or creativity, on a scale you define, for the current term."
      />
      <Table
        rows={skills ?? []}
        id={(k) => k.id}
        empty="No skills defined yet."
        cols={[
          { h: 'Skill', r: (k) => k.name },
          { h: 'Scale', r: (k) => `1 to ${k.maxRating}` },
        ]}
      />
      {can(s, 'results:manage') && (
        <Card title="Add a skill">
          <DataForm
            inline
            endpoint="/results/skills"
            campus="shared"
            submit="Add"
            fields={[
              { name: 'name', label: 'Skill', required: true },
              {
                name: 'maxRating',
                label: 'Highest rating',
                type: 'number',
                min: 2,
                max: 10,
                defaultValue: 5,
                required: true,
              },
            ]}
          />
        </Card>
      )}
      <StudentPicker
        action="/results/aptitude/student"
        classes={classes ?? []}
        classId={sp.classId}
        studentUserId={sp.studentUserId}
        students={cls?.students}
      />
    </div>
  );
}
