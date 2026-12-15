import { todayPk } from '../../../../../lib/format';
import { DataForm } from '../../../kit';
import { PageHead } from '../../../ui';
import { pickItems, places } from '../../data';
import { inventoryPage } from '../../guard';
import { InventoryTabs } from '../../tabs';

export const metadata = { title: 'Add Existing Assets' };

export default async function NewAsset() {
  await inventoryPage(true);
  const [items, locs] = await Promise.all([pickItems('asset'), places()]);
  return (
    <div className="stack">
      <PageHead
        title="Add existing assets"
        sub="For things you already own. Assets you buy get their tags when you receive them."
      />
      <InventoryTabs current="/inventory/assets" />
      {items.length === 0 ? (
        <p className="notice">Add an item of kind “Asset” in the Item Catalog first.</p>
      ) : (
        <DataForm
          endpoint="/inventory/assets"
          submit="Add and tag"
          goto="/inventory/assets"
          fields={[
            {
              name: 'itemId',
              label: 'Item',
              type: 'select',
              required: true,
              options: items.map((i) => ({ value: i.id, label: i.name })),
            },
            {
              name: 'locationId',
              label: 'Kept at',
              type: 'select',
              required: true,
              options: locs.map((l) => ({ value: l.id, label: l.name })),
            },
            {
              name: 'purchaseDate',
              label: 'Bought on',
              type: 'date',
              required: true,
              defaultValue: todayPk(),
            },
            {
              name: 'purchaseCostMinor',
              label: 'Cost of each (PKR)',
              type: 'number',
              money: true,
              min: 0,
              required: true,
            },
            { name: 'count', label: 'How many', type: 'number', min: 1, max: 200, defaultValue: 1 },
            { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 500 },
          ]}
        />
      )}
    </div>
  );
}
