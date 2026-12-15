import { PageHead } from '../../../ui';
import { pickItems, places, suppliers } from '../../data';
import { inventoryPage } from '../../guard';
import { LinesForm } from '../../lines-form';
import { InventoryTabs } from '../../tabs';

export const metadata = { title: 'New Purchase Order' };

export default async function NewPo() {
  await inventoryPage(true);
  const [sup, locs, items] = await Promise.all([suppliers(), places(), pickItems()]);
  return (
    <div className="stack">
      <PageHead
        title="New purchase order"
        sub="Pick the supplier and what you are ordering. You can edit it until you submit it."
      />
      <InventoryTabs current="/inventory/purchase-orders" />
      <LinesForm
        endpoint="/inventory/purchase-orders"
        idempotent
        goto="/inventory/purchase-orders/{id}"
        head={[
          {
            name: 'supplierId',
            label: 'Supplier',
            type: 'select',
            required: true,
            options: sup.map((s) => ({ value: s.id, label: s.name })),
          },
          {
            name: 'deliverToLocationId',
            label: 'Deliver to',
            type: 'select',
            options: locs.map((l) => ({ value: l.id, label: l.name })),
            hint: 'Optional; picks the campus.',
          },
          { name: 'expectedOn', label: 'Expected on', type: 'date' },
          { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 500 },
        ]}
        cols={[
          {
            name: 'itemId',
            label: 'Item',
            type: 'select',
            options: items.map((i) => ({ value: i.id, label: i.name })),
          },
          { name: 'qty', label: 'Quantity', type: 'number', min: 1 },
          { name: 'unitCostMinor', label: 'Cost each (PKR)', type: 'number', money: true, min: 0 },
        ]}
        initial={[{ values: {} }]}
        submit="Save as draft"
        addLabel="Add an item"
      />
    </div>
  );
}
