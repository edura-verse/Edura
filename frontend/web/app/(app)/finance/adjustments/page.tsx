import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead, SideCard, Table } from '../../ui';

export const metadata = { title: 'Fee Adjustments' };

interface J {
  id: string;
  voucherId: string;
  title: string;
  student: string;
  kind: string;
  amountMinor: number;
  reason: string;
  authorizedBy: string;
  at: string;
}

export default async function Adjustments() {
  const s = await requirePermission('finance:read');
  const rows = (await apiGet<J[]>('/finance/adjustments')) ?? [];
  const manage = can(s, 'finance:manage');
  return (
    <div className="stack">
      <PageHead
        title="Fee Adjustments"
        sub="Every scholarship, discount, waiver and late fee, with the reason and who authorised it. Apply one from a voucher's page."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Adjustments"
          unit={['adjustment', 'adjustments']}
          rows={rows}
          id={(r) => r.id}
          empty="No adjustments yet."
          cols={[
            { h: 'Date', r: (r) => fmtDate(r.at.slice(0, 10)) },
            { h: 'Student', r: (r) => r.student },
            { h: 'Voucher', r: (r) => <a href={`/fees/${r.voucherId}`}>{r.title}</a> },
            { h: 'Type', r: (r) => r.kind.replace('_', ' ') },
            { h: 'Amount', r: (r) => pkr(r.amountMinor) },
            { h: 'Reason', r: (r) => r.reason },
            { h: 'Authorised by', r: (r) => r.authorizedBy },
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="fees" title="Charge late fees" sub="Overdue vouchers with a balance">
              <DataForm
                endpoint="/finance/late-fees"
                submit="Charge late fees"
                done="Late fees charged."
                fields={[
                  {
                    name: 'amountMinor',
                    label: 'Late fee (PKR)',
                    type: 'number',
                    money: true,
                    required: true,
                    min: 1,
                  },
                  {
                    name: 'reason',
                    label: 'Reason',
                    defaultValue: 'Late payment fee',
                    required: true,
                  },
                ]}
              />
              <p className="muted">
                Adds the fee once to every overdue voucher that still has a balance and has not been
                charged one. Vouchers made with their own late-fee rule charge it by themselves and
                are skipped.
              </p>
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
