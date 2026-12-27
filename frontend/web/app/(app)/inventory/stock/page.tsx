import Link from 'next/link';
import { pkr } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { opts, PageHead, Pill, Table } from '../../ui';
import { places } from '../data';
import { inventoryPage, PAGE_SIZE, type Paged, qs } from '../guard';
import { InventoryTabs, Pager } from '../tabs';

export const metadata = { title: 'Stock Levels' };

interface Row {
  itemId: string;
  item: string;
  sku: string | null;
  unit: string;
  reorderLevel: number;
  locationId: string;
  location: string;
  qty: number;
  unitCostMinor: number;
  valueMinor: number;
  low: boolean;
}

export default async function Stock({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; locationId?: string; low?: string; page?: string }>;
}) {
  const s = await inventoryPage();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const [list, locs] = await Promise.all([
    apiGet<Paged<Row>>(
      `/inventory/stock${qs({ q: sp.q, locationId: sp.locationId, low: sp.low, page, pageSize: PAGE_SIZE })}`,
    ),
    places(),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Stock Levels"
        sub="How much of each counted item is at each place, and what it is worth."
        actions={
          s.canManage ? (
            <Link
              className="btn secondary"
              href={`/inventory/stock/count${sp.locationId ? `?locationId=${sp.locationId}` : ''}`}
            >
              Count stock
            </Link>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/stock" />
      <form method="get" className="inline-form form card card-body">
        <label>
          Search
          <input name="q" defaultValue={sp.q} placeholder="Item name or code" />
        </label>
        <label>
          Place
          <select name="locationId" defaultValue={sp.locationId ?? ''}>
            <option value="">All places</option>
            {opts(
              locs,
              (l) => l.id,
              (l) => l.name,
            ).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            className="switch"
            type="checkbox"
            name="low"
            value="1"
            defaultChecked={sp.low === '1'}
          />
          <span>Only low stock</span>
        </label>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      {list ? (
        <>
          <Table
            rows={list.rows}
            id={(r) => `${r.itemId}:${r.locationId}`}
            empty="No stock here yet. Use Receive Stock to add some."
            cols={[
              { h: 'Item', r: (r) => <Link href={`/inventory/items/${r.itemId}`}>{r.item}</Link> },
              { h: 'Place', r: (r) => r.location },
              {
                h: 'On hand',
                r: (r) => (
                  <Pill tone={r.qty < 0 ? 'danger' : r.low ? 'warn' : undefined}>
                    {r.qty} {r.unit}
                    {r.low ? ' · low' : ''}
                  </Pill>
                ),
              },
              { h: 'Reorder at', r: (r) => r.reorderLevel || '—' },
              { h: 'Cost each', r: (r) => pkr(r.unitCostMinor) },
              { h: 'Value', r: (r) => pkr(r.valueMinor) },
            ]}
          />
          <Pager
            base="/inventory/stock"
            page={page}
            total={list.total}
            size={PAGE_SIZE}
            params={{ q: sp.q, locationId: sp.locationId, low: sp.low }}
          />
        </>
      ) : (
        <p className="alert" role="alert">
          Stock levels could not be loaded. Please try again.
        </p>
      )}
    </div>
  );
}
