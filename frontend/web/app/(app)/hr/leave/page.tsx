import Link from 'next/link';
import { fmtDate, todayPk } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Table } from '../../ui';
import { PromptButton } from '../client';
import { daysText, LeavePill } from '../hr-ui';

export const metadata = { title: 'Leave Applications' };

interface App {
  id: string;
  userId: string;
  name: string;
  typeName: string;
  paid: boolean;
  from: string;
  to: string;
  halfDay: boolean;
  days: number;
  status: string;
  reason: string | null;
  documentFileId: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
}
interface Page {
  items: App[];
  total: number;
  page: number;
  pageSize: number;
}
export default async function LeaveQueue({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string; pageSize?: string }>;
}) {
  const s = await requirePermission('leave:approve');
  const f = await searchParams;
  const status = f.status ?? '';
  const page = Math.max(1, Number(f.page) || 1);
  const pageSize = [10, 25, 50, 100].includes(Number(f.pageSize)) ? Number(f.pageSize) : 25;
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status) qs.set('status', status);
  // Everyone's applications, the ones waiting for a decision first.
  const data = await apiGet<Page>(`/leave/applications?${qs}`);
  const today = todayPk();
  return (
    <div className="stack">
      <PageHead
        title="Leave Applications"
        sub="Approve or reject leave in your campus. Approved leave appears in staff attendance as leave and is taken off the person's balance."
        actions={
          <Link className="btn secondary" href="/hr/leave/calendar">
            Leave calendar
          </Link>
        }
      />
      <Table
        rows={data?.items ?? []}
        id={(a) => a.id}
        empty={
          status === 'pending' ? 'Nothing is waiting for a decision.' : 'No leave applications.'
        }
        server={{
          total: data?.total ?? 0,
          page,
          pageSize,
          path: '/hr/leave',
          params: { status },
          search: false,
          filters: [
            {
              name: 'status',
              label: 'Show',
              value: status,
              options: [
                { value: 'pending', label: 'Waiting' },
                { value: 'approved', label: 'Approved' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'cancelled', label: 'Cancelled' },
              ],
            },
          ],
        }}
        cols={[
          {
            h: 'Person',
            r: (a) => (
              <span className="cell-stack">
                {a.name}
                <small>{a.reason ?? ''}</small>
              </span>
            ),
          },
          { h: 'Leave', r: (a) => `${a.typeName}${a.paid ? '' : ' (unpaid)'}` },
          {
            h: 'Dates',
            r: (a) =>
              a.from === a.to
                ? `${fmtDate(a.from)}${a.halfDay ? ' (half day)' : ''}`
                : `${fmtDate(a.from)} to ${fmtDate(a.to)}`,
          },
          { h: 'Days', r: (a) => daysText(a.days) },
          {
            h: 'Document',
            r: (a) =>
              a.documentFileId ? <a href={`/api/files/${a.documentFileId}`}>View</a> : '—',
          },
          {
            h: 'Status',
            r: (a) => (
              <>
                <LeavePill status={a.status} />
                {a.decidedBy && <small className="muted"> {a.decidedBy}</small>}
                {a.decisionNote && <small className="muted"> {a.decisionNote}</small>}
              </>
            ),
          },
          {
            h: '',
            right: true,
            r: (a) => (
              <>
                {a.status === 'pending' && a.userId !== s.userId && (
                  <>
                    <ActionButton
                      label="Approve"
                      endpoint={`/leave/applications/${a.id}/decide`}
                      body={{ decision: 'approve' }}
                    />
                    <PromptButton
                      label="Reject"
                      tone="danger"
                      question={`Why is ${a.name}'s leave rejected? (the person sees this)`}
                      endpoint={`/leave/applications/${a.id}/decide`}
                      body={{ decision: 'reject' }}
                    />
                  </>
                )}
                {a.status === 'pending' && a.userId === s.userId && (
                  <small className="muted">Your own: another approver decides</small>
                )}
                {a.status === 'approved' && a.to >= today && (
                  <ActionButton
                    label="Cancel leave"
                    tone="danger"
                    endpoint={`/leave/applications/${a.id}/cancel`}
                    confirm={`Cancel ${a.name}'s approved leave? The days go back to their balance.`}
                  />
                )}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
