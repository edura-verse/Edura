import Link from 'next/link';
import { redirect } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { PageHead, Pill, SideCard, Table } from '../../../ui';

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

/** Teacher Remarks, step 2: a new remark for one student, beside their earlier ones. */
export default async function StudentRemarks({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; studentUserId?: string }>;
}) {
  await requirePermission('results:read');
  const { classId, studentUserId } = await searchParams;
  if (!classId || !studentUserId) redirect('/results/remarks');
  const [sessions, comments, cls, remarks] = await Promise.all([
    apiGet<
      {
        id: string;
        name: string;
        isCurrent: boolean;
        terms: { id: string; name: string; isCurrent: boolean }[];
      }[]
    >('/academics/sessions'),
    apiGet<{ id: string; category: string; text: string }[]>('/results/comments'),
    apiGet<{ students: { userId: string; name: string }[] }>(`/academics/classes/${classId}`),
    apiGet<
      {
        id: string;
        category: string;
        remark: string;
        author: string;
        session: string;
        at: string;
      }[]
    >(`/results/remarks?studentUserId=${studentUserId}`),
  ]);
  const cur = (sessions ?? []).find((s) => s.isCurrent);
  const student = cls?.students.find((x) => x.userId === studentUserId);
  return (
    <div className="stack">
      <Link
        className="back-link"
        href={`/results/remarks?classId=${classId}&studentUserId=${studentUserId}`}
      >
        ← Back to Teacher Remarks
      </Link>
      <PageHead title={student?.name ?? 'Teacher Remarks'} sub="Remarks about this student." />
      {studentUserId && cur && (
        <div className="page-split">
          <Table
            title="Earlier remarks"
            unit={['remark', 'remarks']}
            rows={remarks ?? []}
            id={(r) => r.id}
            empty="None yet."
            cols={[
              { h: 'About', r: (r) => <Pill>{r.category}</Pill> },
              { h: 'Remark', r: (r) => r.remark },
              { h: 'By', r: (r) => r.author },
            ]}
          />
          <div className="side-stack">
            <SideCard icon="chat" title="New remark">
              <DataForm
                endpoint="/results/remarks"
                submit="Save remark"
                extra={{
                  studentUserId: studentUserId,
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
            </SideCard>
          </div>
        </div>
      )}
      {studentUserId && !cur && <p className="notice">Set a current academic session first.</p>}
    </div>
  );
}
