import Link from 'next/link';
import { fmtDate, pkr } from '../../../lib/format';
import { apiGet, requirePermission } from '../../../lib/session';
import { Icon } from '../../icons';
import { ActionButton } from '../kit';
import { type Owed, TrialOwedCard } from '../trial-owed';
import { PageHead, Table } from '../ui';
import { QUOTE_STATUS, type Quote } from './quote-types';

export const metadata = { title: 'Quotes' };

export default async function QuotesPage() {
  const session = await requirePermission('people:manage');
  const [quotes, owed, unquoted] = await Promise.all([
    apiGet<Quote[]>('/quotes').then((r) => r ?? []),
    apiGet<Owed[]>('/quotes/trial-owed').then((r) => r ?? []),
    apiGet<{ userIds: string[] }[]>('/quotes/waiting').then((r) => r ?? []),
  ]);
  const stuck = unquoted.reduce((n, c) => n + c.userIds.length, 0);
  const owner = session.roles.includes('owner');
  const waiting = quotes.filter((q) => q.status === 'awaiting_owner').length;
  return (
    <div className="stack">
      <PageHead
        title="Quotes"
        sub="Everything you buy from Edura, student places and plan upgrades, each with its code, and where each one is."
        actions={
          <Link className="btn" href="/store">
            <Icon name="plus" size={18} /> Student Store
          </Link>
        }
      />
      {owner && waiting > 0 && (
        <p className="notice">
          {waiting} quote{waiting === 1 ? ' is' : 's are'} waiting for your approval before going to
          Edura.
        </p>
      )}
      {stuck > 0 && (
        <p className="notice">
          <span>
            {stuck} student{stuck === 1 ? ' is' : 's are'} waiting for payment and on no quote.
          </span>{' '}
          <ActionButton label="Create quote" endpoint="/quotes/waiting" />
        </p>
      )}
      {owed.length > 0 && <TrialOwedCard owed={owed} />}
      <Table
        rows={quotes}
        id={(q) => q.id}
        empty="No quotes yet. Open the Student Store to enrol new students."
        cols={[
          { h: 'Quote', r: (q) => <Link href={`/quotes/${q.id}`}>{q.label}</Link> },
          { h: 'Campus', r: (q) => q.campus },
          {
            h: 'For',
            r: (q) =>
              q.kind === 'plan_upgrade'
                ? `Plan upgrade: ${q.plan?.from ?? ''} → ${q.plan?.to ?? ''}`
                : `${q.students} student${q.students === 1 ? '' : 's'}`,
          },
          {
            h: 'Total',
            r: (q) =>
              q.kind === 'plan_upgrade' ? `about ${pkr(q.totalMinor)} a month` : pkr(q.totalMinor),
          },
          {
            h: 'Status',
            r: (q) => (
              <span className={`status ${QUOTE_STATUS[q.status].tone}`}>
                {QUOTE_STATUS[q.status].text}
              </span>
            ),
          },
          { h: 'Posted', r: (q) => `${fmtDate(q.createdAt.slice(0, 10))} · ${q.createdBy}` },
        ]}
      />
    </div>
  );
}
