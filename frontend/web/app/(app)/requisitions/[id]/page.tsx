import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pkr } from '../../../../lib/format';
import { apiGet, can, hasFeature, requirePermission } from '../../../../lib/session';
import { pickItems, places, suppliers } from '../../inventory/data';
import { LinesForm } from '../../inventory/lines-form';
import { PO_LABEL } from '../../inventory/po-labels';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Requisition' };

interface D {
  id: string;
  title: string;
  category: string;
  description: string | null;
  quantity: number;
  estimatedCostMinor: number | null;
  status: string;
  requester: string;
  rejectionReason: string | null;
  lines: {
    id: string;
    itemId: string | null;
    item: string | null;
    description: string;
    qty: number;
    estUnitCostMinor: number | null;
  }[];
  purchaseOrders: { id: string; poNo: string; status: string }[];
}

export default async function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePermission('requisitions:request');
  const { id } = await params;
  const d = await apiGet<D>(`/requisitions/${id}`);
  if (!d) notFound();
  const canPo =
    d.status === 'approved' &&
    hasFeature(s, 'inventory') &&
    can(s, 'inventory:manage') &&
    d.lines.length > 0;
  const [items, sup, locs] = canPo
    ? await Promise.all([pickItems(), suppliers(), places()])
    : [[], [], []];
  return (
    <div className="stack">
      <PageHead title={d.title} sub={`${d.category} · asked by ${d.requester}`} />
      <p className="row">
        <Pill
          tone={
            d.status === 'approved' || d.status === 'fulfilled'
              ? 'ok'
              : d.status === 'rejected'
                ? 'danger'
                : 'warn'
          }
        >
          {d.status.replace('_', ' ')}
        </Pill>
        {d.estimatedCostMinor ? (
          <span className="muted">Estimated {pkr(d.estimatedCostMinor)}</span>
        ) : null}
        {d.rejectionReason ? <span className="muted">{d.rejectionReason}</span> : null}
      </p>
      {d.description && <p>{d.description}</p>}
      <Table
        rows={d.lines}
        id={(l) => l.id}
        empty="This request is not itemised."
        cols={[
          { h: 'Item', r: (l) => l.description },
          { h: 'Catalog item', r: (l) => l.item ?? '—' },
          { h: 'Quantity', r: (l) => l.qty },
          {
            h: 'Cost each',
            r: (l) => (l.estUnitCostMinor === null ? '—' : pkr(l.estUnitCostMinor)),
          },
        ]}
      />
      {d.purchaseOrders.length > 0 && (
        <p>
          Purchase orders:{' '}
          {d.purchaseOrders.map((o) => (
            <Link key={o.id} className="pill-link" href={`/inventory/purchase-orders/${o.id}`}>
              {o.poNo} · {PO_LABEL[o.status] ?? o.status}
            </Link>
          ))}
        </p>
      )}
      {canPo && (
        <>
          <h2>Create purchase order</h2>
          <p className="muted">
            Choose a catalog item for any line that does not have one, and confirm the price.
          </p>
          <LinesForm
            endpoint={`/inventory/purchase-orders/from-requisition/${d.id}`}
            idempotent
            canAdd={false}
            goto="/inventory/purchase-orders/{id}"
            head={[
              {
                name: 'supplierId',
                label: 'Supplier',
                type: 'select',
                required: true,
                options: sup.map((x) => ({ value: x.id, label: x.name })),
              },
              {
                name: 'deliverToLocationId',
                label: 'Deliver to',
                type: 'select',
                options: locs.map((l) => ({ value: l.id, label: l.name })),
              },
              { name: 'expectedOn', label: 'Expected on', type: 'date' },
            ]}
            cols={[
              {
                name: 'itemId',
                label: 'Catalog item',
                type: 'select',
                options: items.map((i) => ({ value: i.id, label: i.name })),
              },
              {
                name: 'unitCostMinor',
                label: 'Cost each (PKR)',
                type: 'number',
                money: true,
                min: 0,
              },
            ]}
            initial={d.lines.map((l) => ({
              label: `${l.description} × ${l.qty}`,
              fixed: l.itemId
                ? ({ lineId: l.id, itemId: l.itemId } as Record<string, string>)
                : { lineId: l.id },
              values: {
                unitCostMinor: l.estUnitCostMinor === null ? '' : String(l.estUnitCostMinor / 100),
              },
            }))}
            submit="Create purchase order"
          />
        </>
      )}
      <p>
        <Link href="/requisitions">← All requisitions</Link>
      </p>
    </div>
  );
}
