import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead, Table } from '../../ui';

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
  return (
    <div className="stack">
      <PageHead
        title="Fee Adjustments"
        sub="Every scholarship, discount, waiver and late fee, with the reason and who authorised it. Apply one from a voucher's page."
      />
      <Table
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
      {can(s, 'finance:manage') && (
        <Card title="Charge late fees">
          <p className="muted">
            Adds the fee once to every overdue voucher that still has a balance and has not been
            charged one. Vouchers made with their own late-fee rule charge it by themselves and are
            skipped.
          </p>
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
              { name: 'reason', label: 'Reason', defaultValue: 'Late payment fee', required: true },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
