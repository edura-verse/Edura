import Link from 'next/link';
import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton } from '../../../kit';
import { bps } from '../../../reports/format';
import { ActionLink, PageHead, Pill, Stat, Table } from '../../../ui';
import { NoAccess, OrgTabs } from '../head-office';
import type { Invoice } from './shared';
import { STATUS } from './shared';

export const metadata = { title: 'Franchise billing' };

interface Agreement {
  id: string;
  institutionId: string;
  institute: string;
  royaltyBps: number;
  perStudentMinor: number;
  billingDay: number;
  startsOn: string;
  endsOn: string | null;
  active: boolean;
}
/** os-s10: head office bills each franchised institute a share of the fees it really collected. */
export default async function Franchise() {
  await requirePermission('org:reports');
  const [a, i] = await Promise.all([
    apiGet<{ agreements: Agreement[] }>('/org/franchise/agreements'),
    apiGet<{
      invoices: Invoice[];
      totals: { invoiced: number; adjustments: number; paid: number; owed: number };
    }>('/org/franchise/invoices'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Franchise billing"
        sub="Each franchise agreement says what an institute pays head office: a share of the fees it collected, an amount per active student, or both. Invoices are made from the institute’s real collections for a finished month and are never edited: a mistake is fixed with an adjustment or a void."
        actions={
          <>
            <ActionLink href="/admin/organization/franchise/new">New agreement</ActionLink>
            <ActionLink href="/admin/organization/franchise/issue">Issue an invoice</ActionLink>
          </>
        }
      />
      <OrgTabs active="/admin/organization/franchise" />
      {!a || !i ? (
        <NoAccess>
          Franchise billing is for a Super Admin of the organization, on the Enterprise plan.
        </NoAccess>
      ) : (
        <>
          <dl className="stats">
            <Stat label="Invoiced" value={pkr(i.totals.invoiced)} icon="fees" />
            <Stat label="Adjustments" value={pkr(i.totals.adjustments)} icon="fees" hue="amber" />
            <Stat label="Received" value={pkr(i.totals.paid)} icon="fees" hue="green" />
            <Stat label="Still owed" value={pkr(i.totals.owed)} icon="fees" hue="red" />
          </dl>
          <h2>Invoices</h2>
          <Table
            rows={i.invoices}
            id={(r) => r.id}
            empty="No invoices yet. Add an agreement, then issue the first one."
            cols={[
              {
                h: 'No.',
                r: (r) => (
                  <Link href={`/admin/organization/franchise/invoices/${r.id}`}>{r.invoiceNo}</Link>
                ),
              },
              { h: 'Institute', r: (r) => r.institute },
              { h: 'Month', r: (r) => r.period },
              { h: 'Due', r: (r) => fmtDate(r.dueOn) },
              { h: 'Invoiced', r: (r) => pkr(r.totalMinor), right: true },
              { h: 'Paid', r: (r) => pkr(r.paidMinor), right: true },
              { h: 'Owed', r: (r) => pkr(r.owedMinor), right: true },
              {
                h: 'Status',
                r: (r) => <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>,
              },
            ]}
          />
          <h2>Agreements</h2>
          <Table
            rows={a.agreements}
            id={(r) => r.id}
            empty="No agreements yet."
            cols={[
              { h: 'Institute', r: (r) => r.institute },
              { h: 'Share of fees collected', r: (r) => bps(r.royaltyBps), right: true },
              { h: 'Per active student', r: (r) => pkr(r.perStudentMinor), right: true },
              { h: 'Due on day', r: (r) => r.billingDay, right: true },
              { h: 'From', r: (r) => fmtDate(r.startsOn) },
              { h: 'Until', r: (r) => (r.endsOn ? fmtDate(r.endsOn) : 'No end date') },
              {
                h: 'Status',
                r: (r) => (r.active ? <Pill tone="ok">Active</Pill> : <Pill>Stopped</Pill>),
              },
              {
                h: '',
                right: true,
                r: (r) => (
                  <ActionButton
                    label={r.active ? 'Stop' : 'Restart'}
                    method="PUT"
                    endpoint={`/org/franchise/agreements/${r.id}`}
                    body={{ active: !r.active }}
                    confirm={
                      r.active
                        ? `Stop the agreement with ${r.institute}? Invoices already made stay as they are.`
                        : undefined
                    }
                  />
                ),
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
