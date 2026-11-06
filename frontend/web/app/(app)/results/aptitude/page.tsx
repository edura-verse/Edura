import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, opts, PageHead, Table } from '../../ui';

export const metadata = { title: 'Aptitude Ratings' };

export default async function Aptitude({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  const s = await requirePermission('results:read');
  const sp = await searchParams;
  const [skills, classes, sessions] = await Promise.all([
    apiGet<{ id: string; name: string; maxRating: number }[]>('/results/skills'),
    apiGet<{ id: string; name: string }[]>('/academics/classes'),
    apiGet<
      {
        id: string;
        isCurrent: boolean;
        terms: { id: string; name: string; isCurrent: boolean }[];
      }[]
    >('/academics/sessions'),
  ]);
  const term = (sessions ?? []).flatMap((x) => x.terms).find((t) => t.isCurrent);
  const cls = sp.classId
    ? await apiGet<{ students: { userId: string; name: string }[] }>(
        `/academics/classes/${sp.classId}`,
      )
    : null;
  const ratings =
    sp.studentUserId && term
      ? await apiGet<
          {
            skillId: string;
            name: string;
            rating: number | null;
            maxRating: number;
            comment: string | null;
          }[]
        >(`/results/ratings?studentUserId=${sp.studentUserId}&termId=${term.id}`)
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
      <form method="get" className="inline-form form card card-body">
        <label>
          Class
          <select name="classId" defaultValue={sp.classId ?? ''}>
            <option value="">Choose…</option>
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {cls && (
          <label>
            Student
            <select name="studentUserId" defaultValue={sp.studentUserId ?? ''}>
              <option value="">Choose…</option>
              {cls.students.map((x) => (
                <option key={x.userId} value={x.userId}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn" type="submit">
          Open
        </button>
      </form>
      {!term && sp.studentUserId && (
        <p className="notice">Set a current term first (Academic Periods).</p>
      )}
      {ratings && term && can(s, 'results:enter') && (
        <div className="stack-sm">
          {ratings.map((r) => (
            <Card key={r.skillId} title={`${r.name} (currently ${r.rating ?? 'not rated'})`}>
              <DataForm
                inline
                method="PUT"
                endpoint="/results/ratings"
                submit="Save"
                reset={false}
                extra={{ skillId: r.skillId, studentUserId: sp.studentUserId, termId: term.id }}
                fields={[
                  {
                    name: 'rating',
                    label: `Rating (1-${r.maxRating})`,
                    type: 'select',
                    required: true,
                    defaultValue: r.rating?.toString() ?? '',
                    options: opts(
                      Array.from({ length: r.maxRating }, (_, i) => i + 1),
                      (n) => String(n),
                      (n) => String(n),
                    ),
                  },
                  {
                    name: 'comment',
                    label: 'Comment',
                    defaultValue: r.comment ?? '',
                    maxLength: 300,
                  },
                ]}
              />
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
