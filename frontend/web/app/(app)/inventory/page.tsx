import Link from 'next/link';
import { fmtDateTime, pkr } from '../../../lib/format';
import { apiGet } from '../../../lib/session';
import { PageHead, Pill, Stat, Table } from '../ui';
import { inventoryPage } from './guard';
import { InventoryTabs } from './tabs';

export const metadata = { title: 'Inventory' };

interface Dash {
  items: number;
  lowStockCount: number;
  stockValueMinor: number;
  openPurchaseOrders: number;
  pendingWriteOffs: number;
  assets: { in_store: number; assigned: number; under_maintenance: number; disposed: number };
  lowStock: {
    itemId: string;
    item: string;
    unit: string;
    onHand: number;
    reorderLevel: number;
    shortfall: number;
  }[];
  recentMovements: {
    id: string;
    kind: string;
    item: string;
    location: string;
    qtyDelta: number;
    at: string;
  }[];
}

const KIND: Record<string, string> = {
  receipt: 'Received',
  issue: 'Issued',
  transfer_out: 'Moved out',
  transfer_in: 'Moved in',
  adjustment: 'Count adjustment',
  write_off: 'Written off',
};

export default async function InventoryHome() {
  const s = await inventoryPage();
  const d = await apiGet<Dash>('/inventory/dashboard');
  return (
    <div className="stack">
      <PageHead
        title="Inventory"
        sub="Stock, assets and purchasing for your organization."
        actions={
          s.canManage ? (
            <>
              <Link className="btn" href="/inventory/receive">
                Receive stock
              </Link>
              <Link className="btn secondary" href="/inventory/move">
                Issue or transfer
              </Link>
            </>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory" />
      {!d ? (
        <p className="alert" role="alert">
          The overview could not be loaded. Please try again.
        </p>
      ) : (
        <>
          <dl className="stats">
            <Stat label="Items in the catalog" value={d.items} icon="book" />
            <Stat label="Low on stock" value={d.lowStockCount} icon="bell" />
            <Stat label="Stock value" value={pkr(d.stockValueMinor)} icon="fees" />
            <Stat label="Open purchase orders" value={d.openPurchaseOrders} icon="clipboard" />
            <Stat label="Assets in use" value={d.assets.assigned} icon="check" />
            <Stat label="Waiting for approval" value={d.pendingWriteOffs} icon="shield" />
          </dl>
          <section className="card">
            <header className="card-head">
              <h2>Items at or below the reorder level</h2>
              <Link className="card-more" href="/inventory/stock?low=1">
                View all →
              </Link>
            </header>
            <div className="card-body">
              <Table
                rows={d.lowStock}
                id={(r) => r.itemId}
                empty="Nothing is low on stock."
                cols={[
                  { h: 'Item', r: (r) => r.item },
                  {
                    h: 'On hand',
                    r: (r) => (
                      <Pill tone={r.onHand === 0 ? 'danger' : 'warn'}>
                        {r.onHand} {r.unit}
                      </Pill>
                    ),
                  },
                  { h: 'Reorder level', r: (r) => r.reorderLevel },
                  { h: 'Short by', r: (r) => r.shortfall },
                ]}
              />
            </div>
          </section>
          <section className="card">
            <header className="card-head">
              <h2>Assets</h2>
              <Link className="card-more" href="/inventory/assets">
                Asset Register →
              </Link>
            </header>
            <div className="card-body row">
              <Pill>{d.assets.in_store} in store</Pill>
              <Pill tone="ok">{d.assets.assigned} assigned</Pill>
              <Pill tone={d.assets.under_maintenance ? 'warn' : undefined}>
                {d.assets.under_maintenance} under maintenance
              </Pill>
              <Pill>{d.assets.disposed} disposed</Pill>
            </div>
          </section>
          <section className="card">
            <header className="card-head">
              <h2>Latest stock movements</h2>
              <Link className="card-more" href="/inventory/reports?r=movements">
                All movements →
              </Link>
            </header>
            <div className="card-body">
              <Table
                rows={d.recentMovements}
                id={(r) => r.id}
                empty="No stock has moved yet. Start with Receive stock."
                cols={[
                  { h: 'When', r: (r) => fmtDateTime(r.at) },
                  { h: 'What', r: (r) => KIND[r.kind] ?? r.kind },
                  { h: 'Item', r: (r) => r.item },
                  { h: 'Place', r: (r) => r.location },
                  { h: 'Quantity', r: (r) => (r.qtyDelta > 0 ? `+${r.qtyDelta}` : r.qtyDelta) },
                ]}
              />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
