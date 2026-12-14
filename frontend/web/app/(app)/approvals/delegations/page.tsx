import Link from 'next/link';
import { forbidden } from 'next/navigation';
import { fmtDate, todayPk } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';
import { DelegationForm } from './form';

export const metadata = { title: 'While I am away' };

interface D {
  id: string;
  fromName: string;
  toName: string;
  fromDate: string;
  toDate: string;
  revoked: boolean;
  active: boolean;
}

export default async function Delegations() {
  const s = await requireSession();
  if (s.roles.some((r) => r === 'student' || r === 'guardian')) forbidden();
  const [mine, people] = await Promise.all([
    apiGet<{ given: D[]; received: D[] }>('/approvals/delegations'),
    apiGet<{ userId: string; name: string }[]>('/approvals/delegates'),
  ]);
  const state = (d: D) =>
    d.revoked ? 'Ended' : d.active ? 'Active' : d.toDate < todayPk() ? 'Over' : 'Coming up';
  return (
    <div className="stack">
      <PageHead
        title="While I am away"
        sub="Choose someone to decide what you could decide, for the days you pick (at most 90). They see it in their own Approvals. You can end it at any time."
        actions={
          <Link className="btn secondary" href="/approvals">
            Back to Approvals
          </Link>
        }
      />
      <DelegationForm people={people ?? []} />
      <h2>Handed over by me</h2>
      <Table
        rows={mine?.given ?? []}
        id={(d) => d.id}
        empty="You have not handed your approvals to anyone."
        cols={[
          { h: 'To', r: (d) => d.toName },
          { h: 'From', r: (d) => fmtDate(d.fromDate) },
          { h: 'Until', r: (d) => fmtDate(d.toDate) },
          { h: 'Status', r: (d) => <Pill tone={d.active ? 'ok' : undefined}>{state(d)}</Pill> },
          {
            h: '',
            r: (d) =>
              d.revoked || d.toDate < todayPk() ? null : (
                <ActionButton
                  label="End it"
                  endpoint={`/approvals/delegations/${d.id}`}
                  method="DELETE"
                  confirm={`Stop ${d.toName} deciding for you?`}
                />
              ),
          },
        ]}
      />
      <h2>Handed to me</h2>
      <Table
        rows={mine?.received ?? []}
        id={(d) => d.id}
        empty="Nobody has handed their approvals to you."
        cols={[
          { h: 'From', r: (d) => d.fromName },
          { h: 'Days', r: (d) => `${fmtDate(d.fromDate)} to ${fmtDate(d.toDate)}` },
          { h: 'Status', r: (d) => <Pill tone={d.active ? 'ok' : undefined}>{state(d)}</Pill> },
        ]}
      />
    </div>
  );
}
