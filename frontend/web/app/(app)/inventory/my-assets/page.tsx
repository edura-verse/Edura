import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, forbiddenUnless, hasFeature, requireSession } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'My Assets' };

interface A {
  id: string;
  tagNo: string;
  item: string;
  serialNo: string | null;
  status: string;
  assignedAt: string | null;
  purchaseCostMinor: number;
}

export default async function MyAssets() {
  const s = await requireSession();
  forbiddenUnless(hasFeature(s, 'inventory'));
  const rows = (await apiGet<A[]>('/inventory/my-assets')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="My Assets"
        sub="The equipment you have been given. Hand it back to the store keeper when you leave or no longer need it."
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="You have no assets."
        cols={[
          { h: 'Tag', r: (r) => r.tagNo },
          { h: 'Item', r: (r) => r.item },
          { h: 'Serial number', r: (r) => r.serialNo ?? '—' },
          { h: 'Given', r: (r) => (r.assignedAt ? fmtDate(r.assignedAt.slice(0, 10)) : '—') },
          {
            h: 'Status',
            r: (r) => (
              <Pill tone={r.status === 'under_maintenance' ? 'warn' : 'ok'}>
                {r.status === 'under_maintenance' ? 'In repair' : 'With you'}
              </Pill>
            ),
          },
          { h: 'Worth (cost)', r: (r) => pkr(r.purchaseCostMinor) },
        ]}
      />
    </div>
  );
}
