import Link from 'next/link';
import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { inventoryPage, PAGE_SIZE, type Paged, qs } from '../guard';
import { PO_LABEL, PO_TONE } from '../po-labels';
import { InventoryTabs, Pager } from '../tabs';

export const metadata = { title: 'Purchase Orders' };

interface Po {
  id: string;
  poNo: string;
  status: string;
  supplier: string;
  lineCount: number;
  totalMinor: number;
  createdAt: string;
  expectedOn: string | null;
  requisitionId: string | null;
}

export default async function PurchaseOrders({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const s = await inventoryPage();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const list = await apiGet<Paged<Po>>(
    `/inventory/purchase-orders${qs({ status: sp.status, q: sp.q, page, pageSize: PAGE_SIZE })}`,
  );
  return (
    <div className="stack">
      <PageHead
        title="Purchase Orders"
        sub="What you have ordered from suppliers, and what has arrived."
        actions={
          s.canManage ? (
            <Link className="btn" href="/inventory/purchase-orders/new">
              New purchase order
            </Link>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/purchase-orders" />
      <form method="get" className="inline-form form card card-body">
        <label>
          Search
          <input name="q" defaultValue={sp.q} placeholder="PO number or supplier" />
        </label>
        <label>
          Status
          <select name="status" defaultValue={sp.status ?? ''}>
            <option value="">All</option>
            {Object.entries(PO_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      {list ? (
        <>
          <Table
            rows={list.rows}
            id={(r) => r.id}
            empty="No purchase orders yet."
            cols={[
              {
                h: 'Order',
                r: (r) => <Link href={`/inventory/purchase-orders/${r.id}`}>{r.poNo}</Link>,
              },
              { h: 'Supplier', r: (r) => r.supplier },
              { h: 'Lines', r: (r) => r.lineCount },
              { h: 'Total', r: (r) => pkr(r.totalMinor) },
              { h: 'Created', r: (r) => fmtDate(r.createdAt.slice(0, 10)) },
              {
                h: 'Status',
                r: (r) => <Pill tone={PO_TONE[r.status]}>{PO_LABEL[r.status] ?? r.status}</Pill>,
              },
            ]}
          />
          <Pager
            base="/inventory/purchase-orders"
            page={page}
            total={list.total}
            size={PAGE_SIZE}
            params={{ status: sp.status, q: sp.q }}
          />
        </>
      ) : (
        <p className="alert" role="alert">
          Purchase orders could not be loaded. Please try again.
        </p>
      )}
    </div>
  );
}
