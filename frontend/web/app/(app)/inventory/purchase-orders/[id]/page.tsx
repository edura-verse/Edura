import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet } from '../../../../../lib/session';
import { ActionButton } from '../../../kit';
import { PageHead, Pill, Table } from '../../../ui';
import { inventoryPage } from '../../guard';
import { PO_LABEL, PO_TONE } from '../../po-labels';
import { InventoryTabs } from '../../tabs';

export const metadata = { title: 'Purchase Order' };

interface Po {
  id: string;
  poNo: string;
  status: string;
  supplier: string;
  requisitionId: string | null;
  requisitionTitle: string | null;
  deliverTo: string | null;
  expectedOn: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  totalMinor: number;
  lines: {
    id: string;
    item: string;
    unit: string;
    qty: number;
    unitCostMinor: number;
    receivedQty: number;
  }[];
  receipts: { id: string; grnNo: string; receivedOn: string; location: string }[];
}

export default async function PoPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await inventoryPage();
  const { id } = await params;
  const po = await apiGet<Po>(`/inventory/purchase-orders/${id}`);
  if (!po) notFound();
  const m = s.canManage;
  const post = (path: string) => `/inventory/purchase-orders/${id}/${path}`;
  return (
    <div className="stack">
      <PageHead
        title={po.poNo}
        sub={`${po.supplier} · created by ${po.createdBy} on ${fmtDate(po.createdAt.slice(0, 10))}`}
        actions={
          m ? (
            <>
              {po.status === 'draft' && <ActionButton label="Submit" endpoint={post('submit')} />}
              {po.status === 'approved' && (
                <ActionButton label="Mark as ordered" endpoint={post('order')} />
              )}
              {['approved', 'ordered', 'partially_received'].includes(po.status) && (
                <Link className="btn" href={`/inventory/receive?po=${po.id}`}>
                  Receive goods
                </Link>
              )}
              {po.status === 'partially_received' && (
                <ActionButton
                  label="Close as received"
                  endpoint={post('close')}
                  confirm="Close this order as it stands? The rest will not be received."
                />
              )}
              {po.status === 'rejected' && (
                <ActionButton label="Reopen as draft" endpoint={post('reopen')} />
              )}
              {['draft', 'pending_approval', 'approved', 'ordered', 'rejected'].includes(
                po.status,
              ) && (
                <ActionButton
                  label="Cancel order"
                  tone="danger"
                  endpoint={post('cancel')}
                  confirm="Cancel this purchase order?"
                />
              )}
            </>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/purchase-orders" />
      <p className="row">
        <Pill tone={PO_TONE[po.status]}>{PO_LABEL[po.status] ?? po.status}</Pill>
        {po.deliverTo && <span className="muted">Deliver to {po.deliverTo}</span>}
        {po.expectedOn && <span className="muted">Expected {fmtDate(po.expectedOn)}</span>}
      </p>
      {po.status === 'pending_approval' && (
        <p className="notice">
          This order is at or above the approval limit. It is waiting in{' '}
          <Link href="/admin/approvals">Approvals</Link>.
        </p>
      )}
      {po.requisitionId && (
        <p>
          From requisition: <Link href="/requisitions">{po.requisitionTitle}</Link>
        </p>
      )}
      <Table
        rows={po.lines}
        id={(l) => l.id}
        empty="No lines."
        cols={[
          { h: 'Item', r: (l) => l.item },
          { h: 'Ordered', r: (l) => `${l.qty} ${l.unit}` },
          {
            h: 'Received',
            r: (l) => (
              <Pill tone={l.receivedQty >= l.qty ? 'ok' : l.receivedQty ? 'warn' : undefined}>
                {l.receivedQty}
              </Pill>
            ),
          },
          { h: 'Cost each', r: (l) => pkr(l.unitCostMinor) },
          { h: 'Line total', r: (l) => pkr(l.qty * l.unitCostMinor) },
        ]}
      />
      <p>
        <strong>Total {pkr(po.totalMinor)}</strong>
      </p>
      {po.notes && <p className="muted">{po.notes}</p>}
      <h2>Receipts</h2>
      <Table
        rows={po.receipts}
        id={(r) => r.id}
        empty="Nothing received yet."
        cols={[
          { h: 'Receipt', r: (r) => r.grnNo },
          { h: 'Date', r: (r) => fmtDate(r.receivedOn) },
          { h: 'Into', r: (r) => r.location },
        ]}
      />
    </div>
  );
}
