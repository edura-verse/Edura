import { DataForm } from '../../kit';
import { PageHead } from '../../ui';
import { pickItems, places } from '../data';
import { inventoryPage } from '../guard';
import { InventoryTabs } from '../tabs';

export const metadata = { title: 'Issue / Transfer' };

export default async function Move() {
  await inventoryPage(true);
  const [items, locs] = await Promise.all([pickItems('consumable'), places()]);
  const itemOpts = items.map((i) => ({ value: i.id, label: `${i.name} (${i.unit})` }));
  const locOpts = locs.map((l) => ({ value: l.id, label: l.name }));
  const key = () => crypto.randomUUID();
  return (
    <div className="stack">
      <PageHead
        title="Issue / Transfer"
        sub="Give stock out to a person or class, or move it between places."
      />
      <InventoryTabs current="/inventory/move" />
      <h2>Issue stock</h2>
      <DataForm
        endpoint="/inventory/issue"
        submit="Issue"
        done="Issued."
        extra={{ idempotencyKey: key() }}
        fields={[
          { name: 'itemId', label: 'Item', type: 'select', required: true, options: itemOpts },
          {
            name: 'locationId',
            label: 'From place',
            type: 'select',
            required: true,
            options: locOpts,
          },
          {
            name: 'qty',
            label: 'Quantity',
            type: 'number',
            required: true,
            min: 1,
            defaultValue: 1,
          },
          {
            name: 'note',
            label: 'Given to / reason',
            maxLength: 300,
            placeholder: 'e.g. Ms Sara, Grade 3 art lesson',
          },
        ]}
      />
      <h2>Transfer stock</h2>
      <DataForm
        endpoint="/inventory/transfer"
        submit="Transfer"
        done="Transferred."
        extra={{ idempotencyKey: key() }}
        fields={[
          { name: 'itemId', label: 'Item', type: 'select', required: true, options: itemOpts },
          {
            name: 'fromLocationId',
            label: 'From place',
            type: 'select',
            required: true,
            options: locOpts,
          },
          {
            name: 'toLocationId',
            label: 'To place',
            type: 'select',
            required: true,
            options: locOpts,
          },
          {
            name: 'qty',
            label: 'Quantity',
            type: 'number',
            required: true,
            min: 1,
            defaultValue: 1,
          },
          { name: 'note', label: 'Note', maxLength: 300 },
        ]}
      />
    </div>
  );
}
