import Link from 'next/link';
import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { places } from '../data';
import { inventoryPage, PAGE_SIZE, type Paged, qs } from '../guard';
import { ASSET_LABEL, ASSET_TONE } from '../po-labels';
import { InventoryTabs, Pager } from '../tabs';

export const metadata = { title: 'Asset Register' };

export interface Asset {
  id: string;
  tagNo: string;
  itemId: string;
  item: string;
  serialNo: string | null;
  status: string;
  purchaseDate: string;
  purchaseCostMinor: number;
  location: string | null;
  assignee: string | null;
  assigneeKind: string | null;
  depreciation: { bookValueMinor: number };
}

export default async function Assets({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    status?: string;
    locationId?: string;
    itemId?: string;
    page?: string;
  }>;
}) {
  const s = await inventoryPage();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const [list, locs] = await Promise.all([
    apiGet<Paged<Asset>>(
      `/inventory/assets${qs({ q: sp.q, status: sp.status, locationId: sp.locationId, itemId: sp.itemId, page, pageSize: PAGE_SIZE })}`,
    ),
    places(),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Asset Register"
        sub="Every tagged asset: where it is, who has it, and what it is worth now."
        actions={
          s.canManage ? (
            <>
              <Link className="btn" href="/inventory/assets/new">
                Add existing assets
              </Link>
              <Link className="btn secondary" href="/inventory/labels">
                Print labels
              </Link>
            </>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/assets" />
      <form method="get" className="inline-form form card card-body">
        <label>
          Search
          <input name="q" defaultValue={sp.q} placeholder="Tag, item or serial number" />
        </label>
        <label>
          Status
          <select name="status" defaultValue={sp.status ?? ''}>
            <option value="">All</option>
            {Object.entries(ASSET_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Place
          <select name="locationId" defaultValue={sp.locationId ?? ''}>
            <option value="">All places</option>
            {locs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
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
            empty="No assets yet. Receive an asset item, or add the ones you already own."
            cols={[
              { h: 'Tag', r: (r) => <Link href={`/inventory/assets/${r.id}`}>{r.tagNo}</Link> },
              {
                h: 'Item',
                r: (r) => (
                  <span className="cell-stack">
                    {r.item}
                    <small>{r.serialNo ? `Serial ${r.serialNo}` : ''}</small>
                  </span>
                ),
              },
              {
                h: 'Status',
                r: (r) => (
                  <Pill tone={ASSET_TONE[r.status]}>{ASSET_LABEL[r.status] ?? r.status}</Pill>
                ),
              },
              { h: 'Where / who', r: (r) => r.assignee ?? r.location ?? '—' },
              { h: 'Bought', r: (r) => fmtDate(r.purchaseDate) },
              { h: 'Cost', r: (r) => pkr(r.purchaseCostMinor) },
              {
                h: 'Book value',
                r: (r) => (r.status === 'disposed' ? '—' : pkr(r.depreciation.bookValueMinor)),
              },
            ]}
          />
          <Pager
            base="/inventory/assets"
            page={page}
            total={list.total}
            size={PAGE_SIZE}
            params={{ q: sp.q, status: sp.status, locationId: sp.locationId, itemId: sp.itemId }}
          />
        </>
      ) : (
        <p className="alert" role="alert">
          The register could not be loaded. Please try again.
        </p>
      )}
    </div>
  );
}
