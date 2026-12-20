import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead, SideCard, Table } from '../../ui';
import { StudentPicker } from '../student-picker';

export const metadata = { title: 'Aptitude Ratings' };

export default async function Aptitude({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  const s = await requirePermission('results:read');
  const sp = await searchParams;
  const manage = can(s, 'results:manage');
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
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Skills"
          unit={['skill', 'skills']}
          rows={skills ?? []}
          id={(k) => k.id}
          empty="No skills defined yet."
          cols={[
            { h: 'Skill', r: (k) => k.name },
            { h: 'Scale', r: (k) => `1 to ${k.maxRating}` },
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="star" title="Add a skill">
              <DataForm
                endpoint="/results/skills"
                campus="shared"
                submit="+ Add skill"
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
            </SideCard>
          </div>
        )}
      </div>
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
