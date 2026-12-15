import Link from 'next/link';
import { fmtDate, todayPk } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { pickItems, places } from '../data';
import { inventoryPage, type Paged } from '../guard';
import { LinesForm } from '../lines-form';
import { InventoryTabs } from '../tabs';

export const metadata = { title: 'Receive Stock' };

interface Po {
  id: string;
  poNo: string;
  status: string;
  supplier: string;
  deliverToLocationId: string | null;
  lines: {
    id: string;
    item: string;
    unit: string;
    kind: string;
    qty: number;
    receivedQty: number;
    unitCostMinor: number;
  }[];
}

export default async function Receive({
  searchParams,
}: {
  searchParams: Promise<{ po?: string }>;
}) {
  await inventoryPage(true);
  const { po: poId } = await searchParams;
  const [locs, open, po] = await Promise.all([
    places(),
    apiGet<Paged<{ id: string; poNo: string; supplier: string; status: string }>>(
      '/inventory/purchase-orders?pageSize=100',
    ),
    poId ? apiGet<Po>(`/inventory/purchase-orders/${poId}`) : Promise.resolve(null),
  ]);
  const waiting = (open?.rows ?? []).filter((p) =>
    ['approved', 'ordered', 'partially_received'].includes(p.status),
  );
  const locationField = (def?: string | null) => ({
    name: 'locationId',
    label: 'Received into',
    type: 'select' as const,
    required: true,
    defaultValue: def ?? '',
    options: locs.map((l) => ({ value: l.id, label: l.name })),
  });
  const items = po ? [] : await pickItems();
  return (
    <div className="stack">
      <PageHead
        title="Receive Stock"
        sub="Book goods that arrived, against a purchase order or as opening stock. Assets get their tags now."
      />
      <InventoryTabs current="/inventory/receive" />
      <form method="get" className="inline-form form card card-body">
        <label>
          Receive against
          <select name="po" defaultValue={poId ?? ''}>
            <option value="">Opening stock or a gift (no purchase order)</option>
            {waiting.map((p) => (
              <option key={p.id} value={p.id}>
                {p.poNo} · {p.supplier}
              </option>
            ))}
          </select>
        </label>
        <button className="btn secondary" type="submit">
          Choose
        </button>
      </form>
      {poId && !po ? (
        <p className="alert" role="alert">
          That purchase order was not found.
        </p>
      ) : po ? (
        <>
          <p>
            <Link href={`/inventory/purchase-orders/${po.id}`}>{po.poNo}</Link> · {po.supplier}
          </p>
          <LinesForm
            endpoint="/inventory/receipts"
            idempotent
            skipBlank
            goto={`/inventory/purchase-orders/${po.id}`}
            extra={{ poId: po.id }}
            head={[
              locationField(po.deliverToLocationId),
              {
                name: 'receivedOn',
                label: 'Received on',
                type: 'date',
                required: true,
                defaultValue: todayPk(),
              },
              { name: 'note', label: 'Note', maxLength: 300 },
            ]}
            cols={[
              { name: 'qty', label: 'Receiving now', type: 'number', min: 1 },
              {
                name: 'unitCostMinor',
                label: 'Actual cost each (PKR)',
                type: 'number',
                money: true,
                min: 0,
                placeholder: 'as ordered',
              },
              {
                name: 'serials',
                label: 'Serial numbers (assets)',
                type: 'list',
                placeholder: 'one per unit, comma separated',
              },
            ]}
            canAdd={false}
            initial={po.lines
              .filter((l) => l.qty > l.receivedQty)
              .map((l) => ({
                label: l.item,
                hint: `Ordered ${l.qty}, received ${l.receivedQty}, outstanding ${l.qty - l.receivedQty} ${l.unit}`,
                fixed: { poLineId: l.id },
                values: { qty: String(l.qty - l.receivedQty) },
              }))}
            submit="Book the receipt"
            done="Receipt booked."
          />
        </>
      ) : (
        <LinesForm
          endpoint="/inventory/receipts"
          idempotent
          head={[
            locationField(),
            {
              name: 'receivedOn',
              label: 'Received on',
              type: 'date',
              required: true,
              defaultValue: todayPk(),
            },
            {
              name: 'note',
              label: 'Note',
              maxLength: 300,
              placeholder: 'e.g. Opening stock, donated by the PTA',
            },
          ]}
          cols={[
            {
              name: 'itemId',
              label: 'Item',
              type: 'select',
              options: items.map((i) => ({
                value: i.id,
                label: `${i.name}${i.kind === 'asset' ? ' (asset)' : ''}`,
              })),
            },
            { name: 'qty', label: 'Quantity', type: 'number', min: 1 },
            {
              name: 'unitCostMinor',
              label: 'Cost each (PKR)',
              type: 'number',
              money: true,
              min: 0,
            },
            {
              name: 'serials',
              label: 'Serial numbers (assets)',
              type: 'list',
              placeholder: 'one per unit, comma separated',
            },
          ]}
          initial={[{ values: {} }]}
          submit="Book the receipt"
          addLabel="Add an item"
          done="Receipt booked."
        />
      )}
      <p className="muted">
        Last receipt dates are in <Link href="/inventory/reports?r=movements">Reports</Link>
        {todayPk() ? ` · today is ${fmtDate(todayPk())}` : ''}.
      </p>
    </div>
  );
}
