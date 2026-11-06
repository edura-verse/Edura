import { apiGet, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Teacher Remarks' };

const CATS = [
  'academic',
  'behavior',
  'discipline',
  'participation',
  'attendance',
  'improvement',
  'general',
];

export default async function Remarks({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  await requirePermission('results:read');
  const sp = await searchParams;
  const [classes, sessions, comments] = await Promise.all([
    apiGet<{ id: string; name: string }[]>('/academics/classes'),
    apiGet<
      {
        id: string;
        name: string;
        isCurrent: boolean;
        terms: { id: string; name: string; isCurrent: boolean }[];
      }[]
    >('/academics/sessions'),
    apiGet<{ id: string; category: string; text: string }[]>('/results/comments'),
  ]);
  const cls = sp.classId
    ? await apiGet<{ students: { userId: string; name: string }[] }>(
        `/academics/classes/${sp.classId}`,
      )
    : null;
  const remarks = sp.studentUserId
    ? await apiGet<
        {
          id: string;
          category: string;
          remark: string;
          author: string;
          session: string;
          at: string;
        }[]
      >(`/results/remarks?studentUserId=${sp.studentUserId}`)
    : null;
  const cur = (sessions ?? []).find((s) => s.isCurrent);
  return (
    <div className="stack">
      <PageHead
        title="Teacher Remarks"
        sub="Write about a student's work, behaviour, participation and progress. Pick a reusable comment from the Comment Bank if you like."
      />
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
              {cls.students.map((s) => (
                <option key={s.userId} value={s.userId}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn" type="submit">
          Open
        </button>
      </form>
      {sp.studentUserId && cur && (
        <div className="grid-2">
          <Card title="New remark">
            <DataForm
              endpoint="/results/remarks"
              submit="Save remark"
              extra={{
                studentUserId: sp.studentUserId,
                sessionId: cur.id,
                ...(cur.terms.find((t) => t.isCurrent)
                  ? { termId: cur.terms.find((t) => t.isCurrent)?.id }
                  : {}),
              }}
              fields={[
                {
                  name: 'category',
                  label: 'About',
                  type: 'select',
                  required: true,
                  options: CATS.map((c) => ({ value: c, label: c })),
                },
                {
                  name: 'remark',
                  label: 'Remark',
                  type: 'textarea',
                  required: true,
                  maxLength: 1000,
                },
              ]}
            />
            <p className="hint">
              Comment bank:{' '}
              {(comments ?? [])
                .slice(0, 5)
                .map((c) => `“${c.text}”`)
                .join(' · ') || 'empty'}
              . Copy one into the box.
            </p>
          </Card>
          <Card title="Earlier remarks">
            <Table
              rows={remarks ?? []}
              id={(r) => r.id}
              empty="None yet."
              cols={[
                { h: 'About', r: (r) => <Pill>{r.category}</Pill> },
                { h: 'Remark', r: (r) => r.remark },
                { h: 'By', r: (r) => r.author },
              ]}
            />
          </Card>
        </div>
      )}
      {sp.studentUserId && !cur && <p className="notice">Set a current academic session first.</p>}
    </div>
  );
}
