import Link from 'next/link';
import { fmtDate } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { CONTRACT_LABEL, EmploymentPill, requireHr, UpgradeNotice } from '../hr-ui';

export const metadata = { title: 'Staff Directory' };

interface Row {
  userId: string;
  name: string;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  joinedOn: string | null;
  status: string;
  contractType: string | null;
  contractEnd: string | null;
  manager: string | null;
  onLeaveToday: boolean;
}
interface Page {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
}

export default async function StaffDirectory({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string; pageSize?: string }>;
}) {
  const s = await requireHr('hr:read');
  if (!s) return <UpgradeNotice what="HR" />;
  const f = await searchParams;
  const page = Math.max(1, Number(f.page) || 1);
  const pageSize = [10, 25, 50, 100].includes(Number(f.pageSize)) ? Number(f.pageSize) : 25;
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  for (const k of ['status', 'q'] as const) if (f[k]) qs.set(k, f[k]);
  const data = await apiGet<Page>(`/hr/staff?${qs}`);
  return (
    <div className="stack">
      <PageHead
        title="Staff Directory"
        sub="Everyone who works here, with their employment status. Open a person for their contract, documents, leave and appraisals."
      />
      <Table
        rows={data?.items ?? []}
        id={(x) => x.userId}
        empty="No staff match."
        server={{
          total: data?.total ?? 0,
          page,
          pageSize,
          q: f.q,
          path: '/hr/staff',
          params: { status: f.status },
          filters: [
            {
              name: 'status',
              label: 'Status',
              value: f.status,
              options: [
                { value: 'active', label: 'Active' },
                { value: 'probation', label: 'On probation' },
                { value: 'notice', label: 'Serving notice' },
                { value: 'exited', label: 'Left' },
              ],
            },
          ],
        }}
        cols={[
          {
            h: 'Name',
            r: (x) => (
              <span className="cell-stack">
                <Link href={`/hr/staff/${x.userId}`}>{x.name}</Link>
                <small>{[x.designation, x.department].filter(Boolean).join(' · ') || '—'}</small>
              </span>
            ),
          },
          { h: 'Employee ID', r: (x) => x.employeeId ?? '—' },
          { h: 'Joined', r: (x) => fmtDate(x.joinedOn) },
          {
            h: 'Contract',
            r: (x) =>
              x.contractType
                ? `${CONTRACT_LABEL[x.contractType] ?? x.contractType}${x.contractEnd ? `, to ${fmtDate(x.contractEnd)}` : ''}`
                : '—',
          },
          { h: 'Reports to', r: (x) => x.manager ?? '—' },
          {
            h: 'Status',
            r: (x) => (
              <>
                <EmploymentPill status={x.status} />
                {x.onLeaveToday && <Pill>On leave today</Pill>}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
