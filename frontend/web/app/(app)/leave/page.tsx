import Link from 'next/link';
import { fmtDate, todayPk } from '../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { daysText, LeavePill } from '../hr/hr-ui';
import { ActionButton } from '../kit';
import { PageHead, Table } from '../ui';

export const metadata = { title: 'My Leave' };

interface Balance {
  leaveTypeId: string;
  name: string;
  paid: boolean;
  annualDays: number | null;
  entitled: number;
  taken: number;
  pending: number;
  balance: number;
  available: number | null;
}
interface App {
  id: string;
  typeName: string;
  from: string;
  to: string;
  days: number;
  halfDay: boolean;
  status: string;
  reason: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
}

export default async function MyLeave() {
  const s = await requireSession();
  if (isFamily(s)) return <p className="empty-state">Leave is for staff.</p>;
  const year = Number(todayPk().slice(0, 4));
  const [balances, apps] = await Promise.all([
    apiGet<Balance[]>(`/me/leave/balance?year=${year}`),
    apiGet<App[]>('/me/leave/applications'),
  ]);
  const today = todayPk();
  // Nobody is above the Owner, so their leave needs no approval (the server records it as approved).
  const owner = s.roles.includes('owner');
  return (
    <div className="stack">
      <PageHead
        title="My Leave"
        sub={
          owner
            ? 'Your balance for this year and your leave. As the Owner you need no approval: leave you record is approved at once.'
            : 'Your balance for this year and your applications. Apply here; an approver decides.'
        }
        actions={
          <Link className="btn" href="/leave/new">
            {owner ? 'Record leave' : 'Apply for leave'}
          </Link>
        }
      />
      <h2>Balance for {year}</h2>
      <Table
        rows={balances ?? []}
        id={(b) => b.leaveTypeId}
        empty={
          can(s, 'hr:manage')
            ? 'No leave types are set up yet. Add them under HR, then Leave Types.'
            : 'No leave types are set up yet. Ask HR or an administrator.'
        }
        cols={[
          { h: 'Leave type', r: (b) => `${b.name}${b.paid ? '' : ' (unpaid)'}` },
          { h: 'Entitled', r: (b) => (b.annualDays === null ? 'No limit' : daysText(b.entitled)) },
          { h: 'Taken', r: (b) => daysText(b.taken) },
          { h: 'Waiting for approval', r: (b) => daysText(b.pending) },
          {
            h: 'You can still apply for',
            r: (b) => (b.available === null ? 'No limit' : daysText(b.available)),
          },
        ]}
      />
      <h2>My applications</h2>
      <Table
        rows={apps ?? []}
        id={(a) => a.id}
        empty={owner ? 'You have not recorded any leave.' : 'You have not applied for any leave.'}
        cols={[
          { h: 'Leave', r: (a) => a.typeName },
          {
            h: 'Dates',
            r: (a) =>
              a.from === a.to
                ? `${fmtDate(a.from)}${a.halfDay ? ' (half day)' : ''}`
                : `${fmtDate(a.from)} to ${fmtDate(a.to)}`,
          },
          { h: 'Days', r: (a) => daysText(a.days) },
          {
            h: 'Status',
            r: (a) => (
              <>
                <LeavePill status={a.status} />
                {a.decisionNote && <small className="muted"> {a.decisionNote}</small>}
              </>
            ),
          },
          {
            h: '',
            right: true,
            r: (a) =>
              (a.status === 'pending' || (a.status === 'approved' && a.from > today)) && (
                <ActionButton
                  label="Cancel"
                  tone="danger"
                  endpoint={`/me/leave/applications/${a.id}/cancel`}
                  confirm="Cancel this leave application? Approved days go back to your balance."
                />
              ),
          },
        ]}
      />
    </div>
  );
}
