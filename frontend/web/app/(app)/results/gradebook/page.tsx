import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Gradebook' };

export default async function Gradebook({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string }>;
}) {
  await requirePermission('results:read');
  const { classId } = await searchParams;
  const classes = (await apiGet<{ id: string; name: string }[]>('/academics/classes')) ?? [];
  const g = classId
    ? await apiGet<{
        exams: { id: string; name: string; status: string }[];
        rows: {
          userId: string;
          name: string;
          cells: ({ percent: number; grade: string } | null)[];
        }[];
      }>(`/results/gradebook?classId=${classId}`)
    : null;
  return (
    <div className="stack">
      <PageHead
        title="Gradebook"
        sub="Every student's percentage and grade in each exam of a class."
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Class
          <select name="classId" defaultValue={classId ?? ''} required>
            <option value="">Choose…</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Open
        </button>
      </form>
      {g && (
        <Table
          rows={g.rows}
          id={(r) => r.userId}
          empty="No exams with marks for this class yet."
          cols={[
            { h: 'Student', r: (r) => r.name },
            ...g.exams.map((e, i) => ({
              h: e.name,
              r: (r: (typeof g.rows)[number]) =>
                r.cells[i] ? (
                  <>
                    {r.cells[i]?.percent}% <Pill>{r.cells[i]?.grade}</Pill>
                  </>
                ) : (
                  '—'
                ),
            })),
          ]}
        />
      )}
    </div>
  );
}
