import { apiGet, can } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { PageHead, Pill, SideCard, Table } from '../../ui';
import { places } from '../data';
import { inventoryPage } from '../guard';
import { InventoryTabs } from '../tabs';

export const metadata = { title: 'Inventory Settings' };

interface S {
  allowNegativeStock: boolean;
  poApprovalThresholdMinor: number | null;
  assetTagPrefix: string;
  lowStockAlerts: boolean;
}

export default async function Settings() {
  const s = await inventoryPage();
  const [cfg, cats, locs] = await Promise.all([
    apiGet<S>('/inventory/settings'),
    apiGet<{ id: string; name: string; archived: boolean; items: number }[]>(
      '/inventory/categories',
    ),
    places(),
  ]);
  const owner = can(s, 'settings:manage');
  return (
    <div className="stack">
      <PageHead
        title="Inventory Settings"
        sub="Places, categories and the rules for stock and purchasing."
      />
      <InventoryTabs current="/inventory/settings" />
      <h2>Rules</h2>
      {cfg && owner ? (
        <DataForm
          endpoint="/inventory/settings"
          method="PUT"
          submit="Save rules"
          reset={false}
          fields={[
            {
              name: 'allowNegativeStock',
              label:
                'Allow stock to go below zero (when something was handed out before it was booked in)',
              type: 'checkbox',
              defaultValue: cfg.allowNegativeStock,
            },
            {
              name: 'poApprovalThresholdMinor',
              label: 'Purchase orders at or above this amount need approval (PKR)',
              type: 'number',
              money: true,
              min: 0,
              defaultValue:
                cfg.poApprovalThresholdMinor === null ? '' : cfg.poApprovalThresholdMinor / 100,
              hint: 'Leave empty for no approval. Anyone who manages inventory can decide, but never the person who asked.',
            },
            {
              name: 'assetTagPrefix',
              label: 'Asset tag prefix',
              defaultValue: cfg.assetTagPrefix,
              maxLength: 8,
              hint: '2 to 8 letters or digits. Only tags made from now on use it.',
            },
            {
              name: 'lowStockAlerts',
              label:
                'Tell the stock managers each morning about items at or below their reorder level',
              type: 'checkbox',
              defaultValue: cfg.lowStockAlerts,
            },
          ]}
        />
      ) : cfg ? (
        <dl className="detail-grid">
          <div>
            <dt>Negative stock</dt>
            <dd>{cfg.allowNegativeStock ? 'Allowed' : 'Not allowed'}</dd>
          </div>
          <div>
            <dt>Purchase orders need approval from</dt>
            <dd>
              {cfg.poApprovalThresholdMinor === null
                ? 'No limit set'
                : `PKR ${(cfg.poApprovalThresholdMinor / 100).toLocaleString('en-PK')}`}
            </dd>
          </div>
          <div>
            <dt>Asset tag prefix</dt>
            <dd>{cfg.assetTagPrefix}</dd>
          </div>
          <div>
            <dt>Daily low-stock notice</dt>
            <dd>{cfg.lowStockAlerts ? 'On' : 'Off'}</dd>
          </div>
        </dl>
      ) : (
        <p className="alert" role="alert">
          Settings could not be loaded.
        </p>
      )}
      <div className={s.canManage ? 'page-split' : undefined}>
        <Table
          title="Places"
          unit={['place', 'places']}
          rows={locs}
          id={(l) => l.id}
          empty="No places yet. Add the first store room below."
          cols={[
            { h: 'Place', r: (l) => l.name },
            { h: 'Kind', r: (l) => l.kind },
            { h: 'Stock lines', r: (l) => l.items },
            { h: 'Assets', r: (l) => l.assets },
            ...(s.canManage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (l: (typeof locs)[number]) => (
                      <ActionButton
                        label="Archive"
                        endpoint={`/inventory/locations/${l.id}`}
                        method="PATCH"
                        body={{ archived: true }}
                        confirm="Archive this place? It must be empty."
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
        {s.canManage && (
          <div className="side-stack">
            <SideCard icon="building" title="Add a place">
              <DataForm
                endpoint="/inventory/locations"
                campus="one"
                submit="+ Add place"
                fields={[
                  {
                    name: 'name',
                    label: 'Name',
                    required: true,
                    maxLength: 80,
                    placeholder: 'Main store, Science lab…',
                  },
                  {
                    name: 'kind',
                    label: 'Kind',
                    type: 'select',
                    required: true,
                    defaultValue: 'store',
                    options: [
                      { value: 'store', label: 'Store' },
                      { value: 'lab', label: 'Lab' },
                      { value: 'office', label: 'Office' },
                      { value: 'classroom', label: 'Classroom' },
                      { value: 'other', label: 'Other' },
                    ],
                  },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
      <div className={s.canManage ? 'page-split' : undefined}>
        <Table
          title="Categories"
          unit={['category', 'categories']}
          rows={cats ?? []}
          id={(c) => c.id}
          empty="No categories yet."
          cols={[
            { h: 'Category', r: (c) => c.name },
            { h: 'Items', r: (c) => c.items },
            {
              h: 'Status',
              r: (c) => (c.archived ? <Pill>Archived</Pill> : <Pill tone="ok">Active</Pill>),
            },
            ...(s.canManage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (c: { id: string; archived: boolean }) => (
                      <ActionButton
                        label={c.archived ? 'Restore' : 'Archive'}
                        endpoint={`/inventory/categories/${c.id}`}
                        method="PATCH"
                        body={{ archived: !c.archived }}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
        {s.canManage && (
          <div className="side-stack">
            <SideCard icon="grid" title="Add a category">
              <DataForm
                endpoint="/inventory/categories"
                submit="+ Add category"
                fields={[{ name: 'name', label: 'Name', required: true, maxLength: 80 }]}
              />
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
