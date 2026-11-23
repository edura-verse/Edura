import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Alumni' };

interface Alum {
  userId: string;
  name: string;
  username: string | null;
  lastClass: string;
  section: string;
  yearId: string;
  year: string;
  graduatedAt: string;
}

export default async function AlumniPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  await requirePermission('people:read');
  const { year } = await searchParams;
  const all = (await apiGet<Alum[]>('/promotions/alumni')) ?? [];
  const years = [...new Map(all.map((a) => [a.yearId, a.year])).entries()];
  const rows = year ? all.filter((a) => a.yearId === year) : all;
  return (
    <div className="stack">
      <PageHead
        title="Alumni"
        sub="Students who finished the highest class. They can still sign in to see their own records, but cannot change anything, and are not counted as active students."
      />
      {years.length > 1 && (
        <form method="get" className="inline-form form">
          <label>
            Class of
            <select name="year" defaultValue={year ?? ''}>
              <option value="">Every year</option>
              {years.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn secondary" type="submit">
            Show
          </button>
        </form>
      )}
      <Table
        rows={rows}
        id={(a) => a.userId}
        empty="No alumni yet. Students in the highest class join here when their academic year ends."
        cols={[
          { h: 'Name', r: (a) => a.name },
          { h: 'Username', r: (a) => a.username ?? '—' },
          { h: 'Last class', r: (a) => `${a.lastClass} · ${a.section}` },
          { h: 'Year', r: (a) => <Pill tone="ok">Class of {a.year}</Pill> },
          { h: 'Graduated on', r: (a) => fmtDate(a.graduatedAt.slice(0, 10)) },
        ]}
      />
    </div>
  );
}
