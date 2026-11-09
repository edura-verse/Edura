import { pkr } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Fee Collectors' };

export default async function Collectors({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePermission('finance:read');
  const sp = await searchParams;
  const q = new URLSearchParams(
    Object.entries(sp).filter(([, v]) => v) as [string, string][],
  ).toString();
  const rows =
    (await apiGet<
      { userId: string; name: string; payments: number; totalMinor: number; cashMinor: number }[]
    >(`/finance/collectors?${q}`)) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Fee Collectors"
        sub="Everyone who records fee payments (anyone holding the fee-recording permission) and how much each collected. Give the permission from Users & Roles."
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          From
          <DateInput name="from" defaultValue={sp.from} />
        </label>
        <label>
          To
          <DateInput name="to" defaultValue={sp.to} />
        </label>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      <Table
        rows={rows}
        id={(r) => r.userId}
        empty="No payments in this period."
        cols={[
          { h: 'Collector', r: (r) => r.name },
          { h: 'Payments', r: (r) => r.payments },
          { h: 'Total collected', r: (r) => pkr(r.totalMinor) },
          { h: 'Of which cash (to hand in)', r: (r) => pkr(r.cashMinor) },
        ]}
      />
    </div>
  );
}
